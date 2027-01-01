/**
 * Converts the area outlines and exits of Guild Wars Today (foogw/foogw.github.io) into the
 * compact table the Walking route looks areas up in. All geometry happens here: the app only
 * reads, per 4×4 map units, the one area a point there clearly means.
 *
 * usage: node --import ./scripts/ts-hook.mjs scripts/import-route-areas.ts <checkout of the repository>
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const SOURCE_COMMIT = "024e9bee451bd197b06141c104db4447ee7ec021";
const DESTINATION = resolve("app/features/cartography/renderer/route-area-data.ts");
/** The continents of the game's World Maps: Tyria, Pre-Searing, Cantha and Elona. */
const CONTINENTS = [0, 1, 2, 4];
const CELL = 4;
/** A point off every area's ground still means the nearest area within this many map units... */
const REACH = 40;
/** ...when no other area's ground is nearly as near. */
const CLEAR = 4;
/** An exit further from its own area's ground than this is not trusted. */
const EXIT_OFF = 12;

type Exit = Readonly<{ to: number; at?: readonly [number, number] }>;
type Area = Readonly<{ name: string; type: number; set?: number; exits?: readonly Exit[] }>;
type Walk = Readonly<{ set: number; rings?: readonly number[][]; town?: readonly number[][] }>;
/** Distance to an area's ground in map units, one value per map unit around it. */
type Field = Readonly<{ x0: number; y0: number; width: number; height: number; distance: Float32Array }>;

const root = process.argv[2];
if (root === undefined) throw new Error("usage: import-route-areas.ts <checkout of foogw/foogw.github.io>");
const git = (...args: string[]): string => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
if (git("rev-parse", "HEAD") !== SOURCE_COMMIT) throw new Error(`expected a checkout of ${SOURCE_COMMIT}`);
if (git("status", "--porcelain", "--", "docs/game", "docs/data") !== "") throw new Error("the checkout has local changes");

/** The source files are one JSON value in a `const` statement. */
function readConstant<T>(path: string): T {
  const text = readFileSync(resolve(root!, path), "utf8");
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as T;
}
const areas = readConstant<{ areas: Record<string, Area> }>("docs/game/ground.js").areas;
const closed = readConstant<{ closed: Record<string, number[]> }>("docs/data/routing.js").closed;

/** Fills the rings by the non-zero rule, sampling the middle of each map unit. */
function rasterize(rings: readonly number[][], x0: number, y0: number, width: number, height: number): Uint8Array {
  const ground = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const y = y0 + row + 0.5;
    const crossings: { x: number; turn: number }[] = [];
    for (const ring of rings) {
      for (let at = 0; at < ring.length; at += 2) {
        const ax = ring[at]!, ay = ring[at + 1]!;
        const bx = ring[(at + 2) % ring.length]!, by = ring[(at + 3) % ring.length]!;
        if (ay <= y === by <= y) continue;
        crossings.push({ x: ax + (bx - ax) * (y - ay) / (by - ay), turn: by > ay ? 1 : -1 });
      }
    }
    crossings.sort((a, b) => a.x - b.x);
    let winding = 0;
    for (let at = 0; at + 1 < crossings.length; at += 1) {
      winding += crossings[at]!.turn;
      if (winding === 0) continue;
      const from = Math.max(0, Math.ceil(crossings[at]!.x - x0 - 0.5));
      const to = Math.min(width - 1, Math.floor(crossings[at + 1]!.x - x0 - 0.5));
      for (let column = from; column <= to; column += 1) ground[row * width + column] = 1;
    }
  }
  return ground;
}

/** Squared distance along one line, the lower envelope of parabolas (Felzenszwalb and Huttenlocher). */
function transformLine(values: Float64Array): Float64Array {
  const count = values.length;
  const result = new Float64Array(count);
  const sites = new Int32Array(count);
  const starts = new Float64Array(count + 1);
  let last = -1;
  for (let at = 0; at < count; at += 1) {
    if (values[at] === Infinity) continue;
    let start = -Infinity;
    while (last >= 0) {
      const site = sites[last]!;
      start = (values[at]! + at * at - values[site]! - site * site) / (2 * (at - site));
      if (start > starts[last]!) break;
      last -= 1;
      start = -Infinity;
    }
    last += 1;
    sites[last] = at;
    starts[last] = start;
  }
  if (last < 0) return result.fill(Infinity);
  let current = 0;
  for (let at = 0; at < count; at += 1) {
    while (current < last && starts[current + 1]! < at) current += 1;
    result[at] = (at - sites[current]!) ** 2 + values[sites[current]!]!;
  }
  return result;
}

function field(rings: readonly number[][]): Field {
  const margin = REACH + CLEAR + CELL;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) {
    for (let at = 0; at < ring.length; at += 2) {
      minX = Math.min(minX, ring[at]!); maxX = Math.max(maxX, ring[at]!);
      minY = Math.min(minY, ring[at + 1]!); maxY = Math.max(maxY, ring[at + 1]!);
    }
  }
  const x0 = Math.floor(minX) - margin, y0 = Math.floor(minY) - margin;
  const width = Math.ceil(maxX) + margin - x0, height = Math.ceil(maxY) + margin - y0;
  const ground = rasterize(rings, x0, y0, width, height);
  const squared = Float64Array.from(ground, (cell) => cell === 1 ? 0 : Infinity);
  for (let x = 0; x < width; x += 1) {
    const line = new Float64Array(height);
    for (let y = 0; y < height; y += 1) line[y] = squared[y * width + x]!;
    transformLine(line).forEach((value, y) => { squared[y * width + x] = value; });
  }
  const distance = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    transformLine(squared.slice(y * width, (y + 1) * width)).forEach((value, x) => { distance[y * width + x] = Math.sqrt(value); });
  }
  return { x0, y0, width, height, distance };
}
const distanceAt = (from: Field, x: number, y: number): number => {
  const column = Math.floor(x - from.x0), row = Math.floor(y - from.y0);
  return column < 0 || row < 0 || column >= from.width || row >= from.height ? Infinity : from.distance[row * from.width + column]!;
};

const EXPLORABLE = 2;
/** Each area's whole ground, for its exits, and the part of the map that means this area. */
const fields = new Map<number, Field>();
const claims = new Map<number, Field>();
const outlines = new Map<string, number>();
const sharing: { id: number; outline: string }[] = [];
for (const [key, area] of Object.entries(areas)) {
  const path = resolve(root, `docs/game/walk/${key}.json`);
  if (area.set === undefined || !CONTINENTS.includes(area.set) || !existsSync(path)) continue;
  const walk = JSON.parse(readFileSync(path, "utf8")) as Walk;
  const rings = [...walk.rings ?? [], ...walk.town ?? []];
  if (walk.set !== area.set || rings.length === 0) continue;
  const id = Number(key);
  const ground = field(rings);
  fields.set(id, ground);
  // A mission outpost carries the ground of its whole mission, which an explorable area often
  // shares: there the outpost means only its town, and without a town outline nothing.
  const outline = JSON.stringify(walk.rings);
  if (area.type === EXPLORABLE) { outlines.set(outline, id); claims.set(id, ground); }
  else if (walk.town !== undefined) claims.set(id, field(walk.town));
  else { claims.set(id, ground); sharing.push({ id, outline }); }
}
for (const { id, outline } of sharing) if (outlines.has(outline)) claims.delete(id);

// Both ends of a doorway are listed for some areas, so each direction keeps the end on its own ground.
type Row = readonly [from: number, to: number, x: number, y: number];
const exits: Row[] = [];
const left = { unplaced: 0, unchecked: 0, offGround: 0, closed: 0 };
for (const [from, ground] of fields) {
  const best = new Map<number, { at: readonly [number, number]; off: number }>();
  for (const { to, at } of areas[from]!.exits ?? []) {
    if (closed[from]?.includes(to)) { left.closed += 1; continue; }
    if (!fields.has(to) || areas[to]!.set !== areas[from]!.set) { left.unchecked += 1; continue; }
    if (at === undefined) { left.unplaced += 1; continue; }
    const off = distanceAt(ground, at[0], at[1]);
    if (off < (best.get(to)?.off ?? Infinity)) best.set(to, { at, off });
  }
  for (const [to, { at, off }] of best) {
    if (off > EXIT_OFF) left.offGround += 1;
    else exits.push([from, to, Math.round(at[0]), Math.round(at[1])]);
  }
}
exits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

// Only areas with an exit in or out can be a target; a mission's own copy of an area has none.
const walked = new Set(exits.flatMap(([from, to]) => [from, to]));
function varint(value: number, out: number[]): void {
  let rest = value;
  while (rest > 127) { out.push(rest & 127 | 128); rest >>>= 7; }
  out.push(rest);
}
const tables = CONTINENTS.map((continent) => {
  const ids = [...walked].filter((id) => areas[id]!.set === continent && claims.has(id)).sort((a, b) => a - b);
  const grounds = ids.map((id) => claims.get(id)!);
  const x0 = Math.floor(Math.min(...grounds.map((ground) => ground.x0)) / CELL) * CELL;
  const y0 = Math.floor(Math.min(...grounds.map((ground) => ground.y0)) / CELL) * CELL;
  const width = Math.ceil((Math.max(...grounds.map((ground) => ground.x0 + ground.width)) - x0) / CELL);
  const height = Math.ceil((Math.max(...grounds.map((ground) => ground.y0 + ground.height)) - y0) / CELL);
  const first = new Float32Array(width * height).fill(Infinity);
  const second = new Float32Array(width * height).fill(Infinity);
  const nearest = new Uint16Array(width * height);
  grounds.forEach((ground, index) => {
    const columns = [Math.floor((ground.x0 - x0) / CELL), Math.ceil((ground.x0 + ground.width - x0) / CELL)];
    const rows = [Math.floor((ground.y0 - y0) / CELL), Math.ceil((ground.y0 + ground.height - y0) / CELL)];
    for (let row = Math.max(0, rows[0]!); row < Math.min(height, rows[1]!); row += 1) {
      for (let column = Math.max(0, columns[0]!); column < Math.min(width, columns[1]!); column += 1) {
        const at = row * width + column;
        const off = distanceAt(ground, x0 + (column + 0.5) * CELL, y0 + (row + 0.5) * CELL);
        if (off < first[at]!) { second[at] = first[at]!; first[at] = off; nearest[at] = index + 1; }
        else if (off < second[at]!) second[at] = off;
      }
    }
  });
  const runs: number[] = [];
  let value = 0, length = 0, clear = 0, unclear = 0;
  for (let at = 0; at < first.length; at += 1) {
    const off = first[at]!, next = second[at]!;
    const sure = off <= REACH && (off === 0 ? next > 0 : next - off > CLEAR);
    if (off <= REACH) { if (sure) clear += 1; else unclear += 1; }
    const label = sure ? nearest[at]! : 0;
    if (label !== value) { varint(value, runs); varint(length, runs); value = label; length = 0; }
    length += 1;
  }
  varint(value, runs); varint(length, runs);
  console.log(`continent ${continent}: ${ids.length} areas, ${width}x${height} cells, ${runs.length} bytes, ${(100 * unclear / (clear + unclear)).toFixed(1)}% unclear`);
  return { continent, x0, y0, width, height, ids, runs: Buffer.from(runs).toString("base64") };
});
console.log(`${exits.length} exits; left out: ${JSON.stringify(left)}`);

writeFileSync(DESTINATION, `/**
 * Owns the exits between areas and the area each part of a World Map belongs to, from Guild Wars
 * Today (https://github.com/foogw/foogw.github.io, commit ${SOURCE_COMMIT}),
 * used with its author's permission (THIRD-PARTY-NOTICES.md).
 * Generated by scripts/import-route-areas.ts; do not edit this file by hand.
 */
export type RouteAreaTable = Readonly<{
  continent: number;
  /** The top left corner in continent map units, and the size in cells. */
  x0: number;
  y0: number;
  width: number;
  height: number;
  /** Map ids; a cell's value is a 1-based index into them, 0 where no area is clear. */
  ids: readonly number[];
  /** Base64 of (value, run length) pairs over the cells in rows, each a little-endian base-128 number. */
  runs: string;
}>;

/** Map units along one side of a cell. */
export const ROUTE_AREA_CELL = ${CELL};

/** From map id, to map id, x, y: where one area opens into another, in continent map units. */
export const ROUTE_EXITS: readonly (readonly [from: number, to: number, x: number, y: number])[] = [
${exits.map((row) => `  [${row.join(", ")}],`).join("\n")}
];

export const ROUTE_AREA_TABLES: readonly RouteAreaTable[] = [
${tables.map(({ continent, x0, y0, width, height, ids, runs }) => `  {
    continent: ${continent}, x0: ${x0}, y0: ${y0}, width: ${width}, height: ${height},
    ids: [${ids.join(", ")}],
    runs: "${runs}",
  },`).join("\n")}
];
`);
