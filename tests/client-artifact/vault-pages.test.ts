/**
 * Vault Pages on the real client: the client's own storage window, tab control
 * and layout engine run with the transform in them. Only what needs a running
 * game is replaced: the account's storage facts and the insides of pages, tabs,
 * buttons and the gold row, which answer with a fixed size.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { enhancementCapabilitiesForProfile } from "../../app/shared/enhancement-contracts.js";
import {
  concat, encodeCode, encodeSection, parseCode, sectionById, splitSections, uleb, vectorPayload, WASM_HEADER,
} from "../../app/main/core/wasm-binary.js";
import { enhancementTableSlotFunctions } from "../../app/client/certification/enhancement-table.js";
import { transformEnhancementWasm } from "../../app/client/certification/enhancement-transform.js";
import { verifyLocalClientBytes } from "../../app/client/certification/local-client-verifier.js";
import { orderedCallees, staticOperands } from "../../app/client/certification/relocation-identity.js";
import { rewriteTemplateSaveWasm } from "../../app/client/certification/template-save-compat.js";
import { uniqueExactFunction, wasmEvidence } from "../../app/client/certification/wasm-evidence.js";
import {
  call, encodeName, f32Const, f32Store, i32Const, i32Load, i32Store, localGet, op,
} from "../../app/client/certification/wasm-emit.js";

const PAGE = { width: 211, height: 256 };
const BUTTON = { width: 90, height: 20 };
const MATERIALS = 14;
/** Narrower than the grid, wider than one page, as in the client. */
const DEFAULT_WIDTH = 240;
const EXPAND = 8;
const COLLAPSE = 9;
const SCROLLBAR = 10;
const CLICKED = 7;
/** What a scrollbar tells its window. */
const SCROLL = { down: 7, up: 8, pageDown: 9, pageUp: 10, to: 11 } as const;

type Calls = Record<string, (...args: number[]) => number>;

/** A frame class with one fixed size and no other behaviour. */
const sized = ({ width, height }: typeof PAGE): Uint8Array => concat(
  uleb(0), localGet(0), i32Load(4), i32Const(56), op(0x46, 0x04, 0x40),
  localGet(1), i32Load(8), f32Const(width), f32Store(0),
  localGet(1), i32Load(8), f32Const(height), f32Store(4), op(0x0b, 0x0b),
);
/** A frame class that only stands on `base`, as a skin does without its pictures. */
const standsOn = (base: number, callBase: number): Uint8Array => concat(
  uleb(0), localGet(0), i32Load(4), i32Const(4), op(0x46, 0x04, 0x40),
  localGet(1), i32Load(12), i32Const(base), i32Store(0), op(0x0f, 0x0b),
  localGet(0), localGet(1), localGet(2), call(callBase), op(0x0b),
);
/** Writes each parameter to fixed low memory the client leaves alone. */
const recorded = (address: number, parameters: number): Uint8Array => concat(
  uleb(0), ...Array.from({ length: parameters }, (_, index) =>
    concat(i32Const(address + index * 4), localGet(index), i32Store(0))), op(0x0b),
);
const SAVED_PAGE = 64;
const SELECTION = 96;
const constant = (value: number): Uint8Array => concat(uleb(0), i32Const(value), op(0x0b));
const nothing = concat(uleb(0), op(0x0b));
const trap = concat(uleb(0), op(0x00, 0x0b));

async function prepare() {
  assert.ok(process.env.GW_CLIENT_WASM, "GW_CLIENT_WASM must name the real Gw.jspi.wasm artifact");
  const official = new Uint8Array(await readFile(process.env.GW_CLIENT_WASM));
  // With Quick Item Move, which wraps the same item page and reads the chosen one.
  const capabilities = enhancementCapabilitiesForProfile("features-402600");
  assert.ok(capabilities);
  const verification = verifyLocalClientBytes(official, capabilities);
  assert.equal(verification.status, "proved");
  assert.equal(verification.featureVerdicts?.vaultPages.status, "proved");
  const build = verification.enhancementBuild!;
  const input = rewriteTemplateSaveWasm(official, verification.templateSaveBuild!);
  return { build, input, output: transformEnhancementWasm(input, build, capabilities) };
}
const client = prepare();

/** Parts of the client's frame engine the test drives, by reviewed body. */
const ENGINE = {
  createRoot: ["73cdeec2d2972c670bc8b2443d267e8144cabe5b28e1973d4ce8b47c8b320007", ["i32"], ["i32"]],
  setState: ["770ea0ef0945407ac48a538cb265aa85b302f8a79b8912734aefb9823eac7900", ["i32", "i32", "i32", "i32"], []],
  runLayout: ["f89bafe8365a0eb011a21436ae9e5080d838f28e287c0f3a9487fba48a8578b8", [], []],
  frameAddress: ["4cba034e1e172a61e2fecbe50655b929568b4b6d316073338b376ce5690ae8e7", ["i32"], ["i32"]],
  defaultSize: ["30d79b50b652b58561123c9990cb3d15206361b7204d9a491d309a821a01894b", ["i32", "i32", "i32"], []],
  wheel: ["de0923f80a4509b5519a654f92d06ef7ad4c7e2d0092d80fdbc121eea447d74e", ["f32"], []],
} as const;

type Rect = Readonly<{ x: number; y: number; width: number; height: number }>;

/** Starts the client's frame engine on a screen of this size, for an account with `panes` bought panes. */
async function startClient(options: Readonly<{ width: number; height: number; panes?: number }>) {
  const { build, input, output } = await client;
  const { functions, buttonClass, scrollbarClass } = build.vaultPages!;
  const shape = wasmEvidence(input)!.moduleView();
  const create = functions.createWindow.functionIndex;
  const slots = enhancementTableSlotFunctions(sectionById(splitSections(input), 9));
  const classBody = (slot: number | undefined) => slots.get(slot!)!;
  const transformed = wasmEvidence(output)!.moduleView();
  const wrappedBody = (index: number) => orderedCallees(transformed, index)[0]!;
  // The reviewed creator names its classes and its account readers in this order.
  const classes = staticOperands(shape, create);
  const calls = orderedCallees(shape, create);
  const replaced = new Map<number, Uint8Array>([
    [calls[0]!, trap], // the client's own assertions fail the test
    [calls[2]!, constant(MATERIALS)], // item pages
    [calls[3]!, constant(0b111)], [calls[4]!, constant(options.panes ?? 9)], // panes the account may use
    [calls[6]!, constant(0)], [calls[7]!, constant(1)], [calls[10]!, constant(0)],
    [calls[22]!, nothing], [calls[25]!, constant(0)],
    // The Feature wraps both kinds of page, so the stand-in goes behind the wrapper.
    [wrappedBody(classBody(classes[6])), sized(PAGE)],
    [wrappedBody(classBody(classes[8])), sized({ width: 208, height: 244 })],
    // The client saves the page a tab selects; Quick Item Move reads it back.
    [orderedCallees(shape, functions.notifyWindow.functionIndex)[0]!, recorded(SAVED_PAGE, 2)],
    [functions.drawSelection.functionIndex, recorded(SELECTION, 2)],
    [classBody(classes[9]), nothing], [classBody(classes[10]), sized({ width: 150, height: 24 })],
    [classBody(buttonClass), sized(BUTTON)],
    // The scrollbar keeps the client's own logic; its skin loads pictures.
    [classBody(scrollbarClass), standsOn(
      staticOperands(shape, classBody(scrollbarClass)).find((operand) => slots.has(operand))!,
      orderedCallees(shape, functions.pageControl.functionIndex).at(-1)!,
    )],
    [classBody(staticOperands(shape, functions.pageControl.functionIndex)[4]), sized({ width: 30, height: 24 })],
  ]);
  const windowClass = [...slots].find(([, index]) => index >= shape.functionImportCount
    && orderedCallees(shape, index).length === 3
    && orderedCallees(shape, index)[0] === functions.isCompact.functionIndex)?.[0];
  assert.ok(windowClass !== undefined, "the client has a storage window class");
  const engine = Object.entries(ENGINE).map(([name, [body, params, results]]) =>
    [name, uniqueExactFunction(shape, body, params, results)!] as const);
  const exported = [
    ...Object.entries(functions).map(([name, entry]) => [name, entry.functionIndex] as const), ...engine,
  ];

  const sections = splitSections(output);
  const bodies = parseCode(sectionById(sections, 10));
  for (const [index, body] of replaced) bodies[index - shape.functionImportCount] = body;
  const exports = vectorPayload(sectionById(sections, 7));
  const module = new WebAssembly.Module(Buffer.from(concat(WASM_HEADER, ...sections.map((section) => encodeSection(
    section.id === 10 ? { id: 10, body: encodeCode(bodies) }
      : section.id === 7 ? { id: 7, body: concat(
        uleb(exports.count + exported.length), exports.entries,
        ...exported.map(([name, index]) => concat(encodeName(`test_${name}`), op(0), uleb(index))),
      ) } : section,
  )))));
  const imports: Record<string, Record<string, unknown>> = {};
  for (const entry of WebAssembly.Module.imports(module)) (imports[entry.module] ??= {})[entry.name] = () => 0;
  const instance = new WebAssembly.Instance(module, imports as WebAssembly.Imports);
  const game = instance.exports as unknown as Calls & { memory: WebAssembly.Memory };
  const memory = () => new DataView(game.memory.buffer);

  game.__wasm_call_ctors!();
  // The frame geometry reader names the screen size; the scale follows it.
  const screen = staticOperands(shape, functions.frameGeometry.functionIndex).at(-1)!;
  [options.width, options.height, 1].forEach((value, index) => memory().setFloat32(screen + index * 4, value, true));
  game.test_setState!(game.test_createRoot!(game.malloc!(456)) + 396, 4, 0, 0);
  const scratch = game.malloc!(64);

  /**
   * The client keeps a default width, but no height, for its storage window. The
   * table it loads that from is an ArenaNet file, so the test writes the one row:
   * tables at three words each, { key, flags, width, height } and { key, scale }.
   */
  const table = game.malloc!(64);
  const sizeTables = staticOperands(shape, engine.find(([name]) => name === "defaultSize")![1])[7]!;
  const [rows, , rowCount, sizes, , sizeCount] = [0, 1, 2, 4, 5, 6].map((word) => sizeTables + word * 4);
  const giveDefaultWidth = (frame: number) => {
    const view = memory();
    for (let offset = 0; offset < 64; offset += 4) view.setInt32(table + offset, 0, true);
    view.setInt32(table + 4, 1, true);
    view.setUint16(table + 16, DEFAULT_WIDTH, true);
    view.setInt32(table + 32, 1, true);
    for (const [address, value] of [[rows, table], [rowCount, 1], [sizes, table + 32], [sizeCount, 1]] as const) {
      view.setInt32(address!, value, true);
    }
    view.setInt32(game.test_frameAddress!(frame) + 72, 0, true);
  };

  const open = () => {
    // { unused, has a materials page, has the anniversary page }
    [0, 1, 1].forEach((value, index) => memory().setInt32(scratch + index * 4, value, true));
    const frame = game.test_createFrame!(0, 0x300, 0, windowClass, scratch, 0);
    giveDefaultWidth(frame);
    // The client opens every game window at the size of its contents.
    game.test_setWidth!(frame, 0);
    game.test_setHeight!(frame, 0);
    const child = (id: number) => game.test_childById!(frame, id);
    const pages = child(0);
    const visible = (id: number) => id !== 0 && game.test_isVisible!(id) === 1;
    const rect = (id: number): Rect => {
      game.test_frameGeometry!(id, scratch + 32, scratch + 40, 0, 0);
      const [x, y, width, height] = [32, 36, 40, 44].map((offset) => memory().getFloat32(scratch + offset, true));
      return { x: x!, y: y!, width: width!, height: height! };
    };
    const read = () => {
      game.test_runLayout!();
      return {
        window: rect(frame),
        parts: Object.fromEntries([0, 2, 3, 4, 5, EXPAND, COLLAPSE, SCROLLBAR].filter((id) => visible(child(id)))
          .map((id) => [id, rect(child(id))])) as Record<number, Rect>,
        pages: Array.from({ length: 15 }, (_, id) => id)
          .filter((id) => visible(game.test_childById!(pages, id)))
          .map((id) => ({ id, ...rect(game.test_childById!(pages, id)) })),
        tabs: Array.from({ length: 15 }, (_, id) => id).filter((id) => visible(game.test_childById!(pages, ~id))),
      };
    };
    return {
      read,
      has: (id: number) => child(id) !== 0,
      scroll: (code: number, row = 0) => { game.test_notify!(child(SCROLLBAR), code, row, 0); return read(); },
      /** Turns the wheel with the pointer over the middle of a page. */
      wheel: (movement: number, over: number) => {
        // The client's wheel handler names the pointer's device and position and the scale of the screen.
        const [device, position, , scale] = staticOperands(shape, engine.find(([name]) => name === "wheel")![1]);
        const at = [rect(frame), rect(pages), rect(game.test_childById!(pages, over))];
        const view = memory();
        view.setInt32(device!, 2, true);
        view.setFloat32(position!, (at[0]!.x + at[1]!.x + at[2]!.x + PAGE.width / 2) / view.getFloat32(scale!, true), true);
        view.setFloat32(position! + 4, (at[0]!.y + at[1]!.y + at[2]!.y + PAGE.height / 2) / view.getFloat32(scale! + 4, true), true);
        game.test_wheel!(movement);
        return read();
      },
      /** Presses and releases on a slot of a page, as the slot reports it. */
      clickSlot: (page: number, modifiers = 0) => {
        game.enhancement_quick_item_move_modifiers!(modifiers);
        const target = game.test_childById!(pages, page);
        const slot = game.test_childById!(target, 2) || game.test_createFrame!(target, 0, 2, buttonClass, 0, 0);
        game.test_notify!(slot, page === MATERIALS ? 7 : 8, 0, 0);
        return read();
      },
      savedPage: () => memory().getInt32(SAVED_PAGE + 4, true),
      /** The pages that draw the client's selection frame, with its rectangle. */
      marked: () => Array.from({ length: 15 }, (_, id) => id).flatMap((id) => {
        const target = game.test_childById!(pages, id);
        if (!visible(target)) return [];
        const view = memory();
        view.setInt32(SELECTION, 0, true);
        [target, 8].forEach((value, index) => view.setInt32(scratch + index * 4, value, true));
        const draw = game.malloc!(64);
        view.setInt32(draw, 32, true);
        [0, 0, PAGE.width, PAGE.height].forEach((value, index) => memory().setFloat32(draw + 28 + index * 4, value, true));
        game[id === MATERIALS ? "test_materialsPage" : "test_itemPage"]!(scratch, draw, 0);
        return memory().getInt32(SELECTION, true) === target ? [id] : [];
      }),
      click: (id: number) => { game.test_notify!(child(id), CLICKED, 0, 0); return read(); },
      select: (id: number) => { game.test_sendMessage!(pages, 93, id, 0); return read(); },
    };
  };
  return { open, configure: (on: number) => game.enhancement_configure_vault_pages!(on) };
}

const MACBOOK = { width: 1512, height: 944 };

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width
  && a.y < b.y + b.height && b.y < a.y + a.height;

test("Collapsed is the client's own window under a strip for the button", async () => {
  const game = await startClient(MACBOOK);
  const plain = game.open();
  const before = plain.read();
  assert.equal(plain.has(EXPAND), false);
  assert.equal(game.configure(1), 1);
  const after = game.open().read();
  const { [EXPAND]: expand, ...parts } = after.parts;
  assert.deepEqual(parts, before.parts);
  assert.deepEqual(after.pages, before.pages);
  assert.deepEqual(after.tabs, before.tabs);
  assert.equal(after.window.width, before.window.width);
  assert.equal(after.window.height, before.window.height + BUTTON.height + 4);
  // Centred, like the client's own buttons.
  assert.equal(expand!.x + expand!.width / 2, after.window.width / 2);
  assert.equal(expand!.y, before.window.height);
});

test("Expand shows every owned page side by side and Collapse restores the window", async () => {
  const game = await startClient(MACBOOK);
  game.configure(1);
  const vault = game.open();
  const collapsed = vault.read();
  const expanded = vault.click(EXPAND);
  // 9 bought panes, 3 campaign panes and the anniversary pane: pane 14 stays locked.
  assert.deepEqual(expanded.pages.map(({ id }) => id), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, MATERIALS]);
  assert.deepEqual(expanded.tabs, []);
  assert.deepEqual(Object.keys(expanded.parts).map(Number), [0, 2, 3, 4, 5, COLLAPSE]);
  const [first, ...rest] = expanded.pages;
  assert.equal(new Set(expanded.pages.map(({ x }) => x)).size, 5);
  assert.equal(new Set(expanded.pages.map(({ y }) => y)).size, 3);
  // Page order runs left to right, then down.
  assert.equal(rest.slice(0, 4).every(({ y }, index) => y === first!.y && rest[index]!.x > (rest[index - 1]?.x ?? 0)), true);
  const { 0: grid, ...header } = expanded.parts;
  assert.equal(expanded.window.width <= MACBOOK.width && expanded.window.height <= MACBOOK.height, true);
  for (const part of [...expanded.pages, ...Object.values(header)]) {
    assert.equal(part.x >= 0 && part.y >= 0 && part.x + part.width <= expanded.window.width
      && part.y + part.height <= expanded.window.height, true, JSON.stringify(part));
  }
  for (const cells of [expanded.pages, [grid!, ...Object.values(header)]]) {
    cells.forEach((cell, index) => assert.equal(cells.slice(index + 1).some((other) => overlaps(cell, other)), false));
  }
  assert.deepEqual(vault.click(COLLAPSE), collapsed);
});

test("A page the client selects while expanded hides none and is the one Collapse shows", async () => {
  const game = await startClient(MACBOOK);
  game.configure(1);
  const vault = game.open();
  vault.click(EXPAND);
  assert.equal(vault.select(7).pages.length, 14);
  assert.deepEqual(vault.click(COLLAPSE).pages.map(({ id }) => id), [7]);
});

test("The window takes the width of the grid and gets the client's default width back", async () => {
  const game = await startClient(MACBOOK);
  const plain = game.open().read().window.width;
  assert.equal(plain, DEFAULT_WIDTH);
  game.configure(1);
  const vault = game.open();
  assert.equal(vault.read().window.width, DEFAULT_WIDTH);
  assert.equal(vault.click(EXPAND).window.width > 5 * PAGE.width, true);
  // Storage that opens expanded gets its width too.
  assert.equal(game.open().read().window.width > 5 * PAGE.width, true);
  assert.equal(vault.click(COLLAPSE).window.width, DEFAULT_WIDTH);
});

test("The next window opens the way the last one was left, and off means the client's own", async () => {
  const game = await startClient(MACBOOK);
  game.configure(1);
  game.open().click(EXPAND);
  assert.equal(game.open().read().pages.length, 14);
  game.configure(0);
  const plain = game.open();
  assert.equal(plain.has(EXPAND) || plain.has(COLLAPSE), false);
  assert.deepEqual(plain.read().pages.map(({ id }) => id), [0]);
});

test("The grid follows the screen and the pages the account owns", async () => {
  for (const [screen, pages, columns] of [
    [{ width: 2560, height: 1440 }, 14, 5],
    [{ width: 800, height: 1600 }, 14, 3], // narrow: fewer columns
    [{ width: 2560, height: 700 }, 14, 7], // low and wide: more columns, two rows
    [{ width: 1440, height: 800 }, 10, 5], // too low for any grid: the rows that fit
    [{ ...MACBOOK, panes: 0 }, 5, 5],
  ] as const) {
    const game = await startClient(screen);
    game.configure(1);
    const expanded = game.open().click(EXPAND);
    assert.equal(expanded.pages.length, pages, JSON.stringify(screen));
    assert.equal(new Set(expanded.pages.map(({ x }) => x)).size, columns, JSON.stringify(screen));
  }
});

test("Rows that do not fit the screen scroll one row at a time", async () => {
  const game = await startClient({ width: 1300, height: 800, panes: 14 });
  game.configure(1);
  const vault = game.open();
  const collapsed = vault.read();
  const ids = (view: typeof collapsed) => view.pages.map(({ id }) => id);
  const first = vault.click(EXPAND);
  const [top, middle, bottom] = [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9], [10, 11, 12, MATERIALS]];
  assert.deepEqual(ids(first), [...top!, ...middle!]);
  assert.equal(first.window.height <= 800, true);
  const bar = first.parts[SCROLLBAR]!;
  assert.equal(bar.width > 0 && bar.x + bar.width <= first.window.width, true);
  assert.equal([...first.pages, first.parts[COLLAPSE]!].some((part) => overlaps(part, bar)), false);

  const last = vault.scroll(SCROLL.down);
  assert.deepEqual(ids(last), [...middle!, ...bottom!]);
  // The second row moves up into the first one's place.
  assert.deepEqual(last.pages.slice(0, 5).map(({ x, y }) => [x, y]), first.pages.slice(0, 5).map(({ x, y }) => [x, y]));
  assert.deepEqual(last.window, first.window);
  assert.deepEqual(ids(vault.scroll(SCROLL.down)), ids(last), "stops at the last row");
  assert.deepEqual(vault.scroll(SCROLL.up), first);
  assert.deepEqual(ids(vault.scroll(SCROLL.up)), ids(first), "stops at the first row");
  assert.deepEqual(ids(vault.scroll(SCROLL.pageDown)), ids(last));
  assert.deepEqual(ids(vault.scroll(SCROLL.pageUp)), ids(first));
  assert.deepEqual(ids(vault.scroll(SCROLL.to, 1)), ids(last));
  // The wheel works over the pages: up, in halves of a notch, and not past the end.
  assert.deepEqual(ids(vault.wheel(60, 5)), ids(last));
  assert.deepEqual(ids(vault.wheel(60, 5)), ids(first));
  assert.deepEqual(ids(vault.wheel(120, 5)), ids(first));
  assert.deepEqual(ids(vault.wheel(-120, 5)), ids(last));
  // A tab change by the client keeps the rows; Collapse shows that page alone.
  assert.deepEqual(ids(vault.select(2)), ids(last));
  const after = vault.click(COLLAPSE);
  assert.deepEqual(ids(after), [2]);
  assert.deepEqual([after.window, after.parts, after.tabs], [collapsed.window, collapsed.parts, collapsed.tabs]);
});

test("A grid that fits has no scrollbar", async () => {
  const game = await startClient({ ...MACBOOK, panes: 14 });
  game.configure(1);
  const vault = game.open();
  const expanded = vault.click(EXPAND);
  assert.equal(expanded.parts[SCROLLBAR], undefined);
  assert.deepEqual(vault.wheel(-120, 5), expanded);
});

test("A plain click on a page makes it the one Ctrl-click stores into", async () => {
  const game = await startClient(MACBOOK);
  game.configure(1);
  const vault = game.open();
  vault.clickSlot(3);
  assert.deepEqual(vault.marked(), [], "one page needs no mark");
  vault.select(1);
  const expanded = vault.click(EXPAND);
  assert.deepEqual(vault.marked(), [1]);
  for (const page of [3, 0, MATERIALS, 4]) {
    assert.deepEqual(vault.clickSlot(page), expanded, "nothing moves");
    assert.equal(vault.savedPage(), page);
    assert.deepEqual(vault.marked(), [page]);
  }
  // A click with Ctrl or Shift held is a shortcut for the item.
  vault.clickSlot(2, 1);
  assert.deepEqual([vault.savedPage(), vault.marked()], [4, [4]]);
  const after = vault.click(COLLAPSE);
  assert.deepEqual(after.pages.map(({ id }) => id), [4]);
  assert.deepEqual(vault.marked(), []);
});
