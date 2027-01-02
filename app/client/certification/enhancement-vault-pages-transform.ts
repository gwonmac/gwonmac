/**
 * Vault Pages: an Expand / Collapse button in the client's own storage window.
 *
 * The client creates every storage page when the window opens, stacks them in one
 * tab control and hides all but one. This transform wraps five reviewed functions
 * of that window (create, notify, layout, measure, and the tab control's message
 * handler). Expanded, it shows every page the player owns side by side and puts
 * the gold and the three native buttons in one row above them. Rows that do not
 * fit the screen scroll one row at a time, with the client's own scrollbar or the
 * wheel. Collapsed, the client's own code runs. Pages, slots, buttons and dragging stay the client's.
 *
 * It only shows, hides and places frames. It reads no item and sends nothing to
 * the server. A window without our button runs the client's own code alone, so
 * turning the Feature off takes effect the next time storage opens.
 *
 * Coordinates are interface units with the origin at the bottom left.
 */
import { concat, uleb, type FunctionType } from "../../main/core/wasm-binary.js";
import type { KnownEnhancementBuild } from "./enhancement-build-model.js";
import {
  call, f32Const, f32Load, f32Store, globalGet, globalSet, i32Const, i32Load, i32Store, i32Store16,
  localGet, localSet, op,
} from "./wasm-emit.js";

type VaultPagesCertificate = NonNullable<KnownEnhancementBuild["vaultPages"]>;
type VaultFunctions = VaultPagesCertificate["functions"];
type FunctionIndices = Readonly<Record<keyof VaultFunctions, number>>;
type ResolvedFunction = Readonly<{ localIndex: number; typeIndex: number }>;

export const VAULT_PAGES_CONFIGURE_EXPORT = "enhancement_configure_vault_pages";

/** The functions that are wrapped; the others are only called. */
export const VAULT_PAGES_WRAPPED = [
  "pageControl", "createWindow", "notifyWindow", "layoutWindow", "measureWindow",
  "itemPage", "materialsPage",
] as const satisfies readonly (keyof VaultFunctions)[];
type WrappedName = (typeof VAULT_PAGES_WRAPPED)[number];

/** Child ids in the storage window. The client uses 0 to 7; 8 to 10 are ours. */
const CHILD = Object.freeze({
  pages: 0, gold: 2, deposit: 3, withdraw: 4, depositMaterials: 5, expand: 8, collapse: 9, scrollbar: 10,
});
const HEADER_BUTTONS = [CHILD.deposit, CHILD.withdraw, CHILD.depositMaterials] as const;
/** Frame messages of the client's tab control. */
const MESSAGE = Object.freeze({ wheel: 47, layout: 55, measure: 56, addPage: 86, selectedPage: 89, selectPage: 93 });
/** The notification a button sends when it was clicked. */
const CLICKED = 7;
/** Messages of a storage page, and what its slots report for a press and release without a drag. */
const PAGE_MESSAGE = Object.freeze({ draw: 8, notify: 49 });
const SLOT_CLICKED = Object.freeze({ item: 8, material: 7 });
/** The draw pass above a page's slots, and the layer the client gives frames drawn in it. */
const OVERLAY = Object.freeze({ pass: 32, layer: 5, rect: 28 });
/** The selection frame is drawn this much outside its rectangle; neighbours would cover that. */
const SELECTION_OUTSET = 2;
/** The notification the tab control sends its window when a tab was clicked; its argument is the page. */
const PAGE_CHOSEN = 7;
/** Messages a scrollbar takes, and the notifications it sends its window. */
const SCROLLBAR = Object.freeze({ position: 90, setPage: 95, setPosition: 96, setRange: 97 });
const SCROLLED = Object.freeze({ down: 7, up: 8, pageDown: 9, pageUp: 10, to: 11 });
/** Frames that take the wheel carry this input flag; one notch of a mouse is 120. */
const WHEEL_INPUT = 32;
const WHEEL_NOTCH = 120;
/** The client creates its scrollbars hidden. */
const SCROLLBAR_FLAGS = 256;
const SCROLLBAR_GAP = 4;
/** The flags and style the client gives its own three storage buttons. */
const BUTTON = Object.freeze({ flags: 262_912, style: 5 });
/** Storage has 14 item pages and the materials page. */
const PAGE_LIMIT = 15;

const COLUMNS = 5;
const PAD = 8;
/** The client's own gold row height and least button width. */
const GOLD_HEIGHT = 24;
const BUTTON_WIDTH = 120;
/** The client's space between its own rows in the collapsed window. */
const ROW_GAP = 4;
/** Room for the window frame, its title and our header when the grid must fit the screen. */
const SCREEN_MARGIN_X = 40;
const SCREEN_MARGIN_Y = 80;

/** Grid facts one helper hands to measure and layout, in stack memory. */
const GRID = Object.freeze({
  cellWidth: 0, cellHeight: 4, columns: 8, rows: 12,
  /** The rows that fit the screen; fewer than `rows` means the grid scrolls. */
  shown: 16, bytes: 32,
});

const EXPAND_LABEL = "Expand";
const COLLAPSE_LABEL = "Collapse";

const add = op(0x6a);
const sub = op(0x6b);
const i32Eq = op(0x46);
const i32Ne = op(0x47);
const not = op(0x45);
const and = op(0x71);
const or = op(0x72);
const fAdd = op(0x92);
const fSub = op(0x93);
const fMul = op(0x94);
const fMax = op(0x97);
const toF32 = op(0xb3);
const toI32 = op(0xa8);
const toBits = op(0xbc);
const fromBits = op(0xbe);
const fAbs = op(0x8b);
const select = op(0x1b);
const ret = op(0x0f);
const end = op(0x0b);
const tee = (index: number) => concat(op(0x22), uleb(index));
const when = (condition: Uint8Array, ...body: Uint8Array[]) =>
  concat(condition, op(0x04, 0x40), ...body, end);
const branch = (depth: number) => concat(op(0x0c), uleb(depth));
const branchIf = (depth: number) => concat(op(0x0d), uleb(depth));
const all = (first: Uint8Array, ...rest: Uint8Array[]) =>
  concat(first, ...rest.flatMap((part) => [part, and]));
/** A block whose first instruction may leave it, looping until it does. */
const repeat = (...body: Uint8Array[]) =>
  concat(op(0x02, 0x40, 0x03, 0x40), ...body, branch(0), end, end);

/** Declares `i32` then `f32` locals, which follow the parameters in that order. */
const locals = (i32: number, f32: number) => concat(
  uleb((i32 > 0 ? 1 : 0) + (f32 > 0 ? 1 : 0)),
  ...(i32 > 0 ? [uleb(i32), op(0x7f)] : []),
  ...(f32 > 0 ? [uleb(f32), op(0x7d)] : []),
);

export type VaultPagesGlobals = Readonly<{
  enabled: number;
  expanded: number;
  /** The bits of the width the open window was last given; 0 for the client's own. */
  width: number;
  /** The bits of the wheel movement since the last row. */
  wheel: number;
  /** The storage window the buttons were added to last. */
  window: number;
}>;
export type VaultPagesTypes = Readonly<{
  configure: number; one: number; two: number; three: number;
}>;
export type VaultPagesResolution = Readonly<{
  certificate: VaultPagesCertificate;
  wrapped: Readonly<Record<WrappedName, ResolvedFunction>>;
}> | null;

export function vaultPagesGlobals(base: number): VaultPagesGlobals {
  return Object.freeze({ enabled: base, expanded: base + 1, width: base + 2, wheel: base + 3, window: base + 4 });
}

/** Resolves and rechecks every function whose exact body authorizes this Feature. */
export function resolveVaultPagesTransform(options: Readonly<{
  build: KnownEnhancementBuild;
  enabled: boolean;
  resolveFunction: (
    label: string, functionIndex: number, params: readonly string[], results: readonly string[],
  ) => ResolvedFunction;
  bodyHash: (functionIndex: number) => string;
  fail: (message: string) => never;
}>): VaultPagesResolution {
  if (!options.enabled) return null;
  const certificate = options.build.vaultPages ?? options.fail("Vault Pages is not certified");
  const resolved = new Map<string, ResolvedFunction>();
  for (const [name, entry] of Object.entries(certificate.functions)) {
    const label = `vault pages ${name}`;
    resolved.set(name, options.resolveFunction(label, entry.functionIndex, entry.params, entry.results));
    if (options.bodyHash(entry.functionIndex) !== entry.bodySha256) {
      options.fail(`${label} body does not match its certificate`);
    }
  }
  const wrapped = (name: WrappedName) => resolved.get(name)
    ?? options.fail(`vault pages ${name} is missing`);
  return Object.freeze({
    certificate,
    wrapped: Object.freeze({
      pageControl: wrapped("pageControl"),
      createWindow: wrapped("createWindow"),
      notifyWindow: wrapped("notifyWindow"),
      layoutWindow: wrapped("layoutWindow"),
      measureWindow: wrapped("measureWindow"),
      itemPage: wrapped("itemPage"),
      materialsPage: wrapped("materialsPage"),
    }),
  });
}

/** Reserves signatures at the transform's deterministic type-allocation point. */
export function reserveVaultPagesTypes(options: Readonly<{
  enabled: boolean;
  appendType: (type: FunctionType) => number;
}>): VaultPagesTypes | null {
  if (!options.enabled) return null;
  return Object.freeze({
    configure: options.appendType({ params: [0x7f], results: [0x7f] }),
    one: options.appendType({ params: [0x7f], results: [] }),
    two: options.appendType({ params: [0x7f, 0x7f], results: [] }),
    three: options.appendType({ params: [0x7f, 0x7f, 0x7f], results: [] }),
  });
}

/** Turns the button on or off for storage windows that open from now on. */
export function vaultPagesConfigure(globals: VaultPagesGlobals): Uint8Array {
  return concat(
    locals(0, 0),
    when(concat(localGet(0), i32Const(1), op(0x4b)), i32Const(0), ret),
    localGet(0), globalSet(globals.enabled), i32Const(1), end,
  );
}

export type VaultPagesContext = Readonly<{
  fn: FunctionIndices;
  stack: number;
  buttonClass: number;
  scrollbarClass: number;
  globals: VaultPagesGlobals;
}>;

const enterStack = (c: VaultPagesContext, bytes: number, local: number) => concat(
  globalGet(c.stack), i32Const(bytes), sub, tee(local), globalSet(c.stack),
);
const leaveStack = (c: VaultPagesContext, bytes: number, local: number) => concat(
  localGet(local), i32Const(bytes), add, globalSet(c.stack),
);
const childOf = (c: VaultPagesContext, frame: Uint8Array, id: Uint8Array) =>
  concat(frame, id, call(c.fn.childById));
/** Whether the page with this index can be used: the client disables the tab of a locked one. */
const isOwned = (c: VaultPagesContext, pages: Uint8Array, index: Uint8Array, tab: number) => concat(
  // A tab's child id is its page's, bit-inverted.
  childOf(c, pages, concat(index, i32Const(-1), op(0x73))), tee(tab), op(0x04, 0x7f),
  localGet(tab), call(c.fn.isEnabled), op(0x05), i32Const(0), end,
);
const isOurs = (c: VaultPagesContext, window: Uint8Array) =>
  concat(childOf(c, window, i32Const(CHILD.expand)), i32Const(0), i32Ne);
/** Asks `frame` for its size with no limit; writes two floats at `out`. */
const measure = (c: VaultPagesContext, frame: Uint8Array, sp: number, out: number, zero: number) => concat(
  localGet(sp), i32Const(0), i32Store(zero), localGet(sp), i32Const(0), i32Store(zero + 4),
  localGet(sp), i32Const(out), add, frame, localGet(sp), i32Const(zero), add, call(c.fn.measureFrame),
);
/** Places `frame` at the position and size two float pairs hold. */
const place = (c: VaultPagesContext, frame: Uint8Array, sp: number, position: number, size: number) => concat(
  frame, localGet(sp), i32Const(position), add, localGet(sp), i32Const(size), add, call(c.fn.placeFrame),
);
const storeFloat = (sp: number, offset: number, value: Uint8Array) =>
  concat(localGet(sp), value, f32Store(offset));

/**
 * (pages, out): counts the owned pages, takes the largest as the cell and
 * chooses the columns: five, fewer on a narrow screen, more when that many rows
 * would be taller than the screen and wider still fits. Otherwise the grid
 * shows the rows that fit, at least one.
 */
export function vaultPagesGrid(c: VaultPagesContext): Uint8Array {
  const [pages, out, sp, index, page, count, columns, top, parent, least, tab, shown] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
  const [cellWidth, cellHeight] = [12, 13] as const;
  const bytes = 32;
  const extent = (cells: Uint8Array, cell: number, margin: number) => concat(
    cells, toF32, localGet(cell), fMul, f32Const(margin), fAdd,
  );
  const rows = concat(localGet(count), localGet(columns), add, i32Const(1), sub, localGet(columns), op(0x6e));
  return concat(
    locals(10, 2), enterStack(c, bytes, sp),
    repeat(
      localGet(index), i32Const(PAGE_LIMIT), op(0x4f), branchIf(1),
      childOf(c, localGet(pages), localGet(index)), localSet(page),
      isOwned(c, localGet(pages), localGet(index), tab),
      localGet(index), i32Const(1), add, localSet(index),
      localGet(page), i32Const(0), i32Ne, and, not, branchIf(0),
      measure(c, localGet(page), sp, 0, 8),
      localGet(cellWidth), localGet(sp), f32Load(0), fMax, localSet(cellWidth),
      localGet(cellHeight), localGet(sp), f32Load(4), fMax, localSet(cellHeight),
      localGet(count), i32Const(1), add, localSet(count),
    ),
    // The screen is what the topmost frame lies in.
    localGet(pages), localSet(top),
    repeat(
      localGet(top), call(c.fn.parentFrame), tee(parent), not, branchIf(1),
      localGet(parent), localSet(top),
    ),
    localGet(top), i32Const(0), i32Const(0), localGet(sp), i32Const(16), add, i32Const(0), call(c.fn.frameGeometry),
    i32Const(COLUMNS), localSet(columns),
    when(concat(localGet(count), localGet(columns), op(0x49)), localGet(count), localSet(columns)),
    when(concat(localGet(columns), not), i32Const(1), localSet(columns)),
    repeat(
      localGet(columns), i32Const(2), op(0x49), branchIf(1),
      extent(localGet(columns), cellWidth, SCREEN_MARGIN_X), localGet(sp), f32Load(16), op(0x5f), branchIf(1),
      localGet(columns), i32Const(1), sub, localSet(columns),
    ),
    localGet(columns), localSet(least),
    repeat(
      extent(rows, cellHeight, SCREEN_MARGIN_Y), localGet(sp), f32Load(20), op(0x5f), branchIf(1),
      localGet(columns), i32Const(1), add, localSet(columns),
      // No wider grid is short enough and fits: keep the first one.
      when(concat(
        localGet(columns), localGet(count), op(0x4b),
        extent(localGet(columns), cellWidth, SCREEN_MARGIN_X), localGet(sp), f32Load(16), op(0x5e), or,
      ), localGet(least), localSet(columns), branch(2)),
    ),
    localGet(out), localGet(cellWidth), f32Store(GRID.cellWidth),
    localGet(out), localGet(cellHeight), f32Store(GRID.cellHeight),
    localGet(out), localGet(columns), i32Store(GRID.columns),
    localGet(out), rows, i32Store(GRID.rows),
    localGet(sp), f32Load(20), f32Const(SCREEN_MARGIN_Y), fSub, localGet(cellHeight), f32Const(1), fMax, op(0x95),
    f32Const(1), fMax, toI32, tee(shown), rows, localGet(shown), rows, op(0x49), select, localSet(shown),
    localGet(out), localGet(shown), i32Store(GRID.shown),
    leaveStack(c, bytes, sp), end,
  );
}

/** `cells` cells of `cell` units. Pages bring their own borders, so nothing goes between them. */
const span = (cells: Uint8Array, cell: Uint8Array) => concat(cells, toF32, cell, fMul);
/** Whether the grid at `sp + at` has more rows than it shows. */
const scrolls = (sp: number, at: number) => concat(
  localGet(sp), i32Load(at + GRID.shown), localGet(sp), i32Load(at + GRID.rows), op(0x49),
);

/** (pages, message): answers the tab control's measure message with the grid. */
export function vaultPagesMeasureGrid(c: VaultPagesContext, grid: number): Uint8Array {
  const [pages, message, sp, out] = [0, 1, 2, 3] as const;
  return concat(
    locals(2, 0), enterStack(c, GRID.bytes, sp),
    localGet(pages), localGet(sp), call(grid),
    localGet(message), i32Load(8), localSet(out),
    localGet(out), span(concat(localGet(sp), i32Load(GRID.columns)), concat(localGet(sp), f32Load(GRID.cellWidth))),
    f32Store(0),
    localGet(out), span(concat(localGet(sp), i32Load(GRID.shown)), concat(localGet(sp), f32Load(GRID.cellHeight))), f32Store(4),
    leaveStack(c, GRID.bytes, sp), end,
  );
}

/**
 * (pages, size): shows the owned pages of the rows scrolled to, in page order
 * from the top left, and hides every other page.
 */
export function vaultPagesLayoutGrid(c: VaultPagesContext, grid: number): Uint8Array {
  const [pages, size, sp, index, page, cell, tab, row, left] = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
  const bytes = GRID.bytes + 16;
  const [position, top] = [GRID.bytes, GRID.bytes + 8] as const;
  const columns = concat(localGet(sp), i32Load(GRID.columns));
  const width = concat(localGet(sp), f32Load(GRID.cellWidth));
  const height = concat(localGet(sp), f32Load(GRID.cellHeight));
  return concat(
    locals(6, 1), enterStack(c, bytes, sp),
    localGet(pages), localGet(sp), call(grid),
    childOf(c, concat(localGet(pages), call(c.fn.parentFrame)), i32Const(CHILD.scrollbar)),
    i32Const(SCROLLBAR.position), i32Const(0), localGet(sp), i32Const(top), add, call(c.fn.sendMessage),
    localGet(size), f32Load(0), span(columns, width), fSub, f32Const(0.5), fMul, f32Const(0), fMax, localSet(left),
    repeat(
      localGet(index), i32Const(PAGE_LIMIT), op(0x4f), branchIf(1),
      childOf(c, localGet(pages), localGet(index)), localSet(page),
      isOwned(c, localGet(pages), localGet(index), tab),
      localGet(index), i32Const(1), add, localSet(index),
      localSet(tab),
      localGet(page), not, branchIf(0),
      when(concat(localGet(tab), not), localGet(page), i32Const(0), call(c.fn.setVisible), branch(1)),
      localGet(cell), columns, op(0x6e), localGet(sp), i32Load(top), sub, localSet(row),
      // Unsigned, so a row above the first shown one is out of range too.
      when(concat(localGet(row), localGet(sp), i32Load(GRID.shown), op(0x4f)),
        localGet(cell), i32Const(1), add, localSet(cell),
        localGet(page), i32Const(0), call(c.fn.setVisible), branch(1)),
      localGet(page), i32Const(1), call(c.fn.setVisible),
      storeFloat(sp, position, concat(
        localGet(left), localGet(cell), columns, op(0x70), toF32, width, fMul, fAdd,
      )),
      storeFloat(sp, position + 4, concat(
        localGet(size), f32Load(4), height, fSub,
        localGet(row), toF32, height, fMul, fSub,
      )),
      // The grid facts start with the cell size, so they serve as the page size.
      place(c, localGet(page), sp, position, GRID.cellWidth),
      localGet(cell), i32Const(1), add, localSet(cell),
    ),
    leaveStack(c, bytes, sp), end,
  );
}

/**
 * (pages): expanded, hides the tabs; the grid's layout shows the pages.
 * Collapsed, shows the selected page alone and every tab, as the client does.
 */
export function vaultPagesShow(c: VaultPagesContext): Uint8Array {
  const [pages, sp, index, page, tab] = [0, 1, 2, 3, 4] as const;
  const bytes = 16;
  return concat(
    locals(4, 0), enterStack(c, bytes, sp),
    localGet(sp), i32Const(-1), i32Store(0),
    localGet(pages), i32Const(MESSAGE.selectedPage), i32Const(0), localGet(sp), call(c.fn.sendMessage),
    repeat(
      localGet(index), i32Const(PAGE_LIMIT), op(0x4f), branchIf(1),
      childOf(c, localGet(pages), localGet(index)), localSet(page),
      // A tab's child id is its page's, bit-inverted.
      childOf(c, localGet(pages), concat(localGet(index), i32Const(-1), op(0x73))), localSet(tab),
      when(all(concat(localGet(page), i32Const(0), i32Ne), concat(localGet(tab), i32Const(0), i32Ne)),
        when(concat(globalGet(c.globals.expanded), not),
          localGet(page), localGet(sp), i32Load(0), localGet(index), i32Eq, call(c.fn.setVisible)),
        // The selection frame moved to or from this page.
        localGet(page), call(c.fn.redraw),
        localGet(tab), globalGet(c.globals.expanded), not, call(c.fn.setVisible),
      ),
      localGet(index), i32Const(1), add, localSet(index),
    ),
    leaveStack(c, bytes, sp), end,
  );
}

/** (window): applies the current mode to the buttons and pages and asks for a new layout. */
export function vaultPagesRefresh(c: VaultPagesContext, show: number): Uint8Array {
  const [window, pages] = [0, 1] as const;
  return concat(
    locals(1, 0),
    childOf(c, localGet(window), i32Const(CHILD.expand)), globalGet(c.globals.expanded), not, call(c.fn.setVisible),
    childOf(c, localGet(window), i32Const(CHILD.collapse)), globalGet(c.globals.expanded), call(c.fn.setVisible),
    childOf(c, localGet(window), i32Const(CHILD.pages)), tee(pages), not, op(0x04, 0x40), ret, end,
    // The expanded layout turns both on again when the grid scrolls.
    childOf(c, localGet(window), i32Const(CHILD.scrollbar)), i32Const(0), call(c.fn.setVisible),
    localGet(pages), i32Const(0), i32Const(WHEEL_INPUT), call(c.fn.setInput),
    localGet(pages), call(show),
    // The same three calls the client makes when the player picks another tab.
    localGet(pages), call(c.fn.redraw), localGet(pages), call(c.fn.relayout), localGet(pages), call(c.fn.resize),
    end,
  );
}

/**
 * (window): gives the expanded window the width its contents ask for. The client
 * keeps a default width for the storage window and only fits its height. Each
 * width is set once, so a window the client clamps cannot lay out for ever.
 */
export function vaultPagesFit(c: VaultPagesContext): Uint8Array {
  const [window, sp] = [0, 1] as const;
  const bytes = 16;
  return concat(
    locals(1, 0),
    when(concat(globalGet(c.globals.expanded), not), ret),
    enterStack(c, bytes, sp),
    measure(c, localGet(window), sp, 0, 8),
    when(concat(localGet(sp), i32Load(0), globalGet(c.globals.width), i32Ne),
      localGet(sp), i32Load(0), globalSet(c.globals.width),
      localGet(window), localGet(sp), f32Load(0), call(c.fn.setWidth)),
    leaveStack(c, bytes, sp), end,
  );
}

function createButton(
  c: VaultPagesContext, window: Uint8Array, sp: number, button: number, id: number, text: string,
): Uint8Array {
  // A literal in the client's encoded text: two markers, the characters, 1, 0.
  const codes = [0x108, 0x107, ...[...text].map((letter) => letter.charCodeAt(0)), 1, 0];
  return concat(
    ...codes.map((code, index) => concat(localGet(sp), i32Const(code), i32Store16(index * 2))),
    window, i32Const(BUTTON.flags), i32Const(id), i32Const(c.buttonClass), localGet(sp), i32Const(0),
    call(c.fn.createFrame), tee(button),
    i32Const(c.buttonClass), i32Const(BUTTON.style), i32Const(0), call(c.fn.styleFrame),
  );
}

/** Adds the two buttons and the scrollbar after the client built its window. */
export function vaultPagesCreate(c: VaultPagesContext, original: number, refresh: number): Uint8Array {
  const [self, message, sp, window, button] = [0, 1, 2, 3, 4] as const;
  const bytes = 32;
  return concat(
    locals(3, 0),
    localGet(self), localGet(message), call(original),
    // The client's compact layout picks pages from a list and keeps it.
    when(concat(globalGet(c.globals.enabled), not, call(c.fn.isCompact), or), ret),
    localGet(self), i32Load(4), localSet(window),
    when(concat(childOf(c, localGet(window), i32Const(CHILD.pages)), not), ret),
    enterStack(c, bytes, sp),
    createButton(c, localGet(window), sp, button, CHILD.expand, EXPAND_LABEL),
    createButton(c, localGet(window), sp, button, CHILD.collapse, COLLAPSE_LABEL),
    localGet(window), i32Const(SCROLLBAR_FLAGS), i32Const(CHILD.scrollbar), i32Const(c.scrollbarClass),
    i32Const(0), i32Const(0), call(c.fn.createFrame), op(0x1a),
    leaveStack(c, bytes, sp),
    i32Const(0), globalSet(c.globals.width),
    localGet(window), globalSet(c.globals.window),
    localGet(window), call(refresh), end,
  );
}

/** Takes the click on either button and the scrollbar's moves; every other notification stays the client's. */
export function vaultPagesNotify(
  c: VaultPagesContext, original: number, refresh: number, fit: number, scroll: number,
): Uint8Array {
  const [self, message, child, window] = [0, 1, 2, 3] as const;
  return concat(
    locals(2, 0),
    localGet(message), i32Load(4), localSet(child),
    when(concat(localGet(child), i32Const(CHILD.expand), i32Eq, localGet(child), i32Const(CHILD.collapse), i32Eq, or),
      when(concat(localGet(message), i32Load(8), i32Const(CLICKED), i32Eq),
        localGet(child), i32Const(CHILD.expand), i32Eq, globalSet(c.globals.expanded),
        localGet(self), i32Load(4), tee(window), call(refresh),
        // Zero returns the size to the client, also after the player moved the window.
        i32Const(0), globalSet(c.globals.width),
        localGet(window), f32Const(0), call(c.fn.setWidth),
        localGet(window), f32Const(0), call(c.fn.setHeight),
        localGet(window), call(fit)),
      ret),
    when(concat(localGet(child), i32Const(CHILD.scrollbar), i32Eq),
      childOf(c, concat(localGet(self), i32Load(4)), i32Const(CHILD.pages)), localGet(message), call(scroll), ret),
    localGet(self), localGet(message), call(original), end,
  );
}

/** (pages, rows): scrolls by this many rows; the scrollbar stops at the first and the last. */
export function vaultPagesScrollBy(c: VaultPagesContext): Uint8Array {
  const [pages, rows, bar, sp] = [0, 1, 2, 3] as const;
  const bytes = 16;
  return concat(
    locals(2, 0), enterStack(c, bytes, sp),
    childOf(c, concat(localGet(pages), call(c.fn.parentFrame)), i32Const(CHILD.scrollbar)), tee(bar),
    i32Const(SCROLLBAR.position), i32Const(0), localGet(sp), call(c.fn.sendMessage),
    localGet(bar), i32Const(SCROLLBAR.setPosition), localGet(sp), i32Load(0), localGet(rows), add,
    i32Const(0), call(c.fn.sendMessage),
    localGet(pages), call(c.fn.relayout), localGet(pages), call(c.fn.redraw),
    leaveStack(c, bytes, sp), end,
  );
}

/** (pages, notification): a click on an arrow or beside the handle, or the handle dragged to a row. */
export function vaultPagesScroll(c: VaultPagesContext, grid: number, scrollBy: number): Uint8Array {
  const [pages, message, code, sp] = [0, 1, 2, 3] as const;
  const bytes = GRID.bytes;
  const moves = (value: number, rows: Uint8Array) => when(
    concat(localGet(code), i32Const(value), i32Eq), localGet(pages), rows, call(scrollBy),
  );
  const shown = concat(localGet(sp), i32Load(GRID.shown));
  return concat(
    locals(2, 0), enterStack(c, bytes, sp),
    localGet(message), i32Load(8), localSet(code),
    localGet(pages), localGet(sp), call(grid),
    moves(SCROLLED.down, i32Const(1)),
    moves(SCROLLED.up, i32Const(-1)),
    moves(SCROLLED.pageDown, shown),
    moves(SCROLLED.pageUp, concat(i32Const(0), shown, sub)),
    when(concat(localGet(code), i32Const(SCROLLED.to), i32Eq),
      childOf(c, concat(localGet(pages), call(c.fn.parentFrame)), i32Const(CHILD.scrollbar)),
      i32Const(SCROLLBAR.setPosition), localGet(message), i32Load(12), i32Const(0), call(c.fn.sendMessage),
      localGet(pages), i32Const(0), call(scrollBy)),
    leaveStack(c, bytes, sp), end,
  );
}

/** (pages, movement): adds up the wheel and moves one row for each notch. */
export function vaultPagesWheel(c: VaultPagesContext, scrollBy: number): Uint8Array {
  const [pages, movement, sum] = [0, 1, 2] as const;
  return concat(
    locals(0, 1),
    globalGet(c.globals.wheel), fromBits, localGet(movement), f32Load(0), fAdd, localSet(sum),
    when(concat(localGet(sum), fAbs, f32Const(WHEEL_NOTCH), op(0x60)),
      localGet(pages), i32Const(-1), i32Const(1), localGet(sum), f32Const(0), op(0x5e), select, call(scrollBy),
      f32Const(0), localSet(sum)),
    localGet(sum), toBits, globalSet(c.globals.wheel), end,
  );
}

/** Expanded header items from the left: gold, then the three native buttons. */
const headerWidth = (c: VaultPagesContext, window: number, sp: number, width: number, height: number) => concat(
  measure(c, childOf(c, localGet(window), i32Const(CHILD.gold)), sp, 0, 8),
  localGet(sp), f32Load(0), f32Const(2 * PAD), fAdd, localSet(width),
  f32Const(GOLD_HEIGHT), localSet(height),
  ...HEADER_BUTTONS.map((id) => concat(
    measure(c, childOf(c, localGet(window), i32Const(id)), sp, 0, 8),
    localGet(width), localGet(sp), f32Load(0), f32Const(BUTTON_WIDTH), fMax, fAdd, f32Const(PAD), fAdd, localSet(width),
    localGet(height), localGet(sp), f32Load(4), fMax, localSet(height),
  )),
  measure(c, childOf(c, localGet(window), i32Const(CHILD.collapse)), sp, 0, 8),
  localGet(width), localGet(sp), f32Load(0), fAdd, f32Const(PAD), fAdd, localSet(width),
  localGet(height), localGet(sp), f32Load(4), fMax, f32Const(PAD), fAdd, localSet(height),
);

/** (self, { width, height, out }): the client's size plus a strip for Expand, or header plus grid. */
export function vaultPagesMeasure(c: VaultPagesContext, original: number, grid: number): Uint8Array {
  const [self, message, sp, window, out] = [0, 1, 2, 3, 4] as const;
  const [width, height] = [5, 6] as const;
  const bytes = 16 + GRID.bytes;
  return concat(
    locals(3, 2),
    localGet(self), i32Load(4), localSet(window),
    when(concat(isOurs(c, localGet(window)), not),
      localGet(self), localGet(message), call(original), ret),
    localGet(message), i32Load(8), localSet(out),
    enterStack(c, bytes, sp),
    globalGet(c.globals.expanded), op(0x04, 0x40),
      headerWidth(c, window, sp, width, height),
      measure(c, childOf(c, localGet(window), i32Const(CHILD.pages)), sp, 0, 8),
      localGet(out), localGet(sp), f32Load(0), f32Store(0),
      localGet(out), localGet(sp), f32Load(4), localGet(height), fAdd, f32Store(4),
      childOf(c, localGet(window), i32Const(CHILD.pages)), localGet(sp), i32Const(16), add, call(grid),
      when(scrolls(sp, 16),
        measure(c, childOf(c, localGet(window), i32Const(CHILD.scrollbar)), sp, 0, 8),
        localGet(out), localGet(out), f32Load(0), localGet(sp), f32Load(0), fAdd, f32Const(SCROLLBAR_GAP), fAdd,
        f32Store(0)),
      localGet(out), localGet(out), f32Load(0), localGet(width), fMax, f32Store(0),
    op(0x05),
      localGet(self), localGet(message), call(original),
      measure(c, childOf(c, localGet(window), i32Const(CHILD.expand)), sp, 0, 8),
      localGet(out), localGet(out), f32Load(4), localGet(sp), f32Load(4), fAdd, f32Const(ROW_GAP), fAdd, f32Store(4),
    end,
    leaveStack(c, bytes, sp), end,
  );
}

/** (self, size): the client's layout under a strip with Expand, or header row above the grid. */
export function vaultPagesLayout(c: VaultPagesContext, original: number, fit: number, grid: number): Uint8Array {
  const [self, size, sp, window, bar] = [0, 1, 2, 3, 4] as const;
  const [width, height, x, barWidth] = [5, 6, 7, 8] as const;
  const bytes = 32 + GRID.bytes;
  const tell = (message: number, value: Uint8Array) =>
    concat(localGet(bar), i32Const(message), value, i32Const(0), call(c.fn.sendMessage));
  /** Puts the item measured at sp+0 in the header's middle, at `left`. */
  const inHeader = (id: number, left: Uint8Array) => concat(
    storeFloat(sp, 16, left),
    storeFloat(sp, 20, concat(
      localGet(size), f32Load(4), localGet(height), localGet(sp), f32Load(4), fAdd, f32Const(0.5), fMul, fSub,
    )),
    place(c, childOf(c, localGet(window), i32Const(id)), sp, 16, 0),
  );
  const rightEdge = concat(localGet(size), f32Load(0), localGet(sp), f32Load(0), fSub, f32Const(PAD), fSub);
  return concat(
    locals(3, 4),
    localGet(self), i32Load(4), localSet(window),
    when(concat(isOurs(c, localGet(window)), not),
      localGet(self), localGet(size), call(original), ret),
    enterStack(c, bytes, sp),
    globalGet(c.globals.expanded), op(0x04, 0x40),
      localGet(window), call(fit),
      headerWidth(c, window, sp, width, height),
      // The Collapse button was measured last.
      inHeader(CHILD.collapse, rightEdge),
      measure(c, childOf(c, localGet(window), i32Const(CHILD.gold)), sp, 0, 8),
      storeFloat(sp, 4, f32Const(GOLD_HEIGHT)),
      inHeader(CHILD.gold, f32Const(PAD)),
      localGet(sp), f32Load(0), f32Const(2 * PAD), fAdd, localSet(x),
      ...HEADER_BUTTONS.map((id) => concat(
        measure(c, childOf(c, localGet(window), i32Const(id)), sp, 0, 8),
        storeFloat(sp, 0, concat(localGet(sp), f32Load(0), f32Const(BUTTON_WIDTH), fMax)),
        inHeader(id, localGet(x)),
        localGet(x), localGet(sp), f32Load(0), fAdd, f32Const(PAD), fAdd, localSet(x),
      )),
      // The scrollbar counts rows; it keeps its position inside what it is told.
      childOf(c, localGet(window), i32Const(CHILD.scrollbar)), localSet(bar),
      childOf(c, localGet(window), i32Const(CHILD.pages)), localGet(sp), i32Const(32), add, call(grid),
      tell(SCROLLBAR.setPage, concat(localGet(sp), i32Load(32 + GRID.shown))),
      localGet(sp), i32Const(0), i32Store(0),
      localGet(sp), localGet(sp), i32Load(32 + GRID.rows), i32Const(1), sub, i32Store(4),
      tell(SCROLLBAR.setRange, localGet(sp)),
      localGet(bar), scrolls(sp, 32), call(c.fn.setVisible),
      childOf(c, localGet(window), i32Const(CHILD.pages)),
      i32Const(WHEEL_INPUT), i32Const(0), scrolls(sp, 32), select,
      i32Const(0), i32Const(WHEEL_INPUT), scrolls(sp, 32), select, call(c.fn.setInput),
      when(scrolls(sp, 32),
        measure(c, localGet(bar), sp, 0, 8),
        localGet(sp), f32Load(0), localSet(barWidth),
        storeFloat(sp, 4, concat(localGet(size), f32Load(4), localGet(height), fSub, f32Const(0), fMax)),
        storeFloat(sp, 16, concat(localGet(size), f32Load(0), localGet(barWidth), fSub)), storeFloat(sp, 20, f32Const(0)),
        place(c, localGet(bar), sp, 16, 0),
        localGet(barWidth), f32Const(SCROLLBAR_GAP), fAdd, localSet(barWidth)),
      storeFloat(sp, 0, concat(localGet(size), f32Load(0), localGet(barWidth), fSub)),
      storeFloat(sp, 4, concat(localGet(size), f32Load(4), localGet(height), fSub, f32Const(0), fMax)),
      storeFloat(sp, 16, f32Const(0)), storeFloat(sp, 20, f32Const(0)),
      place(c, childOf(c, localGet(window), i32Const(CHILD.pages)), sp, 16, 0),
    op(0x05),
      measure(c, childOf(c, localGet(window), i32Const(CHILD.expand)), sp, 0, 8),
      // Centred with the client's own buttons, one row gap below the window's edge.
      storeFloat(sp, 0, concat(localGet(sp), f32Load(0), f32Const(BUTTON_WIDTH), fMax)),
      localGet(sp), f32Load(4), f32Const(2 * ROW_GAP), fAdd, localSet(height),
      inHeader(CHILD.expand, concat(localGet(size), f32Load(0), localGet(sp), f32Load(0), fSub, f32Const(0.5), fMul)),
      localGet(sp), f32Load(4), f32Const(ROW_GAP), fAdd, localSet(height),
      storeFloat(sp, 0, concat(localGet(size), f32Load(0))),
      storeFloat(sp, 4, concat(localGet(size), f32Load(4), localGet(height), fSub, f32Const(0), fMax)),
      localGet(self), localGet(sp), call(original),
    end,
    leaveStack(c, bytes, sp), end,
  );
}

/** ({ frame, message }, wparam, lparam): answers layout, measure and the wheel while the vault is expanded. */
export function vaultPagesControl(
  c: VaultPagesContext, original: number, helpers: Readonly<{
    measureGrid: number; layoutGrid: number; wheel: number; show: number;
  }>,
): Uint8Array {
  const [message, wparam, lparam, id, frame, parent] = [0, 1, 2, 3, 4, 5] as const;
  const is = (value: number) => concat(localGet(id), i32Const(value), i32Eq);
  return concat(
    locals(3, 0),
    localGet(message), i32Load(4), localSet(id),
    when(concat(
      globalGet(c.globals.expanded), not,
      is(MESSAGE.layout), is(MESSAGE.measure), or, is(MESSAGE.wheel), or, is(MESSAGE.addPage), or, is(MESSAGE.selectPage), or, not, or,
    ), localGet(message), localGet(wparam), localGet(lparam), call(original), ret),
    localGet(message), i32Load(0), tee(frame), call(c.fn.parentFrame), tee(parent), op(0x04, 0x7f),
      isOurs(c, localGet(parent)), op(0x05), i32Const(0), end, not, op(0x04, 0x40),
      localGet(message), localGet(wparam), localGet(lparam), call(original), ret, end,
    when(is(MESSAGE.layout), localGet(frame), localGet(wparam), call(helpers.layoutGrid), ret),
    when(is(MESSAGE.measure), localGet(frame), localGet(wparam), call(helpers.measureGrid), ret),
    when(is(MESSAGE.wheel), localGet(frame), localGet(wparam), call(helpers.wheel), ret),
    localGet(message), localGet(wparam), localGet(lparam), call(original),
    // The client just hid a page for another one.
    localGet(frame), call(helpers.show), localGet(frame), call(c.fn.relayout), end,
  );
}

/**
 * ({ frame, message }, wparam, lparam): expanded, a plain click on any slot of a
 * page selects that page, as its tab does, and the selected page carries the
 * client's own selection frame. Quick Item Move stores into that page. A click
 * with Control or Shift, as Quick Item Move reads them, is its shortcut and
 * changes nothing here.
 */
export function vaultPagesPage(
  c: VaultPagesContext, original: number, clicked: number, modifiers: number | null,
): Uint8Array {
  const [message, wparam, lparam, id, frame, pages, sp, index] = [0, 1, 2, 3, 4, 5, 6, 7] as const;
  const bytes = 32;
  const rect = 16;
  const is = (value: number) => concat(localGet(id), i32Const(value), i32Eq);
  const edge = (offset: number, inset: number) => storeFloat(sp, rect + offset,
    concat(localGet(wparam), f32Load(OVERLAY.rect + offset), f32Const(inset), fAdd));
  return concat(
    locals(5, 0),
    localGet(message), i32Load(0), localSet(frame),
    localGet(message), i32Load(4), localSet(id),
    localGet(message), localGet(wparam), localGet(lparam), call(original),
    when(concat(globalGet(c.globals.expanded), not, is(PAGE_MESSAGE.draw), is(PAGE_MESSAGE.notify), or, not, or), ret),
    when(concat(is(PAGE_MESSAGE.draw), op(0x04, 0x7f),
      localGet(wparam), i32Load(0), i32Const(OVERLAY.pass), and, not,
      op(0x05),
      localGet(wparam), i32Load(8), i32Const(clicked), i32Ne,
      modifiers === null ? i32Const(0) : globalGet(modifiers), or,
      end), ret),
    // The client shows the same kind of page in other windows.
    when(concat(localGet(frame), call(c.fn.parentFrame), tee(pages), not), ret),
    when(concat(localGet(pages), call(c.fn.parentFrame), globalGet(c.globals.window), i32Ne), ret),
    when(concat(globalGet(c.globals.window), not), ret),
    when(concat(isOurs(c, globalGet(c.globals.window)), not), ret),
    when(is(PAGE_MESSAGE.draw),
      enterStack(c, bytes, sp),
      localGet(sp), i32Const(-1), i32Store(0),
      localGet(pages), i32Const(MESSAGE.selectedPage), i32Const(0), localGet(sp), call(c.fn.sendMessage),
      when(concat(childOf(c, localGet(pages), concat(localGet(sp), i32Load(0))), localGet(frame), i32Eq),
        edge(0, SELECTION_OUTSET), edge(4, SELECTION_OUTSET),
        edge(8, -SELECTION_OUTSET), edge(12, -SELECTION_OUTSET),
        localGet(frame), localGet(sp), i32Const(rect), add, i32Const(OVERLAY.layer),
        i32Const(1), i32Const(0), i32Const(0), call(c.fn.drawSelection)),
      leaveStack(c, bytes, sp), ret),
    repeat(
      localGet(index), i32Const(PAGE_LIMIT), op(0x4f), branchIf(1),
      when(concat(childOf(c, localGet(pages), localGet(index)), localGet(frame), i32Eq),
        localGet(pages), i32Const(MESSAGE.selectPage), localGet(index), i32Const(0), call(c.fn.sendMessage),
        // A tab also tells the window, which saves the page; the message alone does not.
        localGet(pages), i32Const(PAGE_CHOSEN), localGet(index), i32Const(0), call(c.fn.notify), ret),
      localGet(index), i32Const(1), add, localSet(index),
    ),
    end,
  );
}

/** Installs the whole Feature as one contribution. */
export function applyVaultPagesTransform(options: Readonly<{
  resolution: NonNullable<VaultPagesResolution>;
  globals: VaultPagesGlobals;
  /** Where Quick Item Move keeps the held Control and Shift; null when this build leaves it out. */
  modifiersGlobal: number | null;
  types: VaultPagesTypes;
  nextBodies: Uint8Array[];
  appendFunction: (typeIndex: number, body: Uint8Array) => number;
}>): readonly Readonly<{ name: string; index: number }>[] {
  const { certificate, wrapped } = options.resolution;
  const { types, nextBodies, appendFunction: append } = options;
  const fn = Object.fromEntries(Object.entries(certificate.functions)
    .map(([name, entry]) => [name, entry.functionIndex])) as FunctionIndices;
  const c: VaultPagesContext = {
    fn,
    stack: certificate.stackPointerGlobal,
    buttonClass: certificate.buttonClass,
    scrollbarClass: certificate.scrollbarClass,
    globals: options.globals,
  };
  const grid = append(types.two, vaultPagesGrid(c));
  const measureGrid = append(types.two, vaultPagesMeasureGrid(c, grid));
  const layoutGrid = append(types.two, vaultPagesLayoutGrid(c, grid));
  const scrollBy = append(types.two, vaultPagesScrollBy(c));
  const scroll = append(types.two, vaultPagesScroll(c, grid, scrollBy));
  const wheel = append(types.two, vaultPagesWheel(c, scrollBy));
  const show = append(types.one, vaultPagesShow(c));
  const refresh = append(types.one, vaultPagesRefresh(c, show));
  const fit = append(types.one, vaultPagesFit(c));
  const wrap = (name: WrappedName, body: (original: number) => Uint8Array) => {
    const { localIndex, typeIndex } = wrapped[name];
    nextBodies[localIndex] = body(append(typeIndex, nextBodies[localIndex]!));
  };
  wrap("createWindow", (original) => vaultPagesCreate(c, original, refresh));
  wrap("notifyWindow", (original) => vaultPagesNotify(c, original, refresh, fit, scroll));
  wrap("measureWindow", (original) => vaultPagesMeasure(c, original, grid));
  wrap("layoutWindow", (original) => vaultPagesLayout(c, original, fit, grid));
  wrap("pageControl", (original) => vaultPagesControl(c, original, { measureGrid, layoutGrid, wheel, show }));
  wrap("itemPage", (original) => vaultPagesPage(c, original, SLOT_CLICKED.item, options.modifiersGlobal));
  wrap("materialsPage", (original) => vaultPagesPage(c, original, SLOT_CLICKED.material, options.modifiersGlobal));
  return Object.freeze([Object.freeze({
    name: VAULT_PAGES_CONFIGURE_EXPORT,
    index: append(types.configure, vaultPagesConfigure(options.globals)),
  })]);
}
