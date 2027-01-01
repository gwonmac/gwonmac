/**
 * Adds Foo's reviewed captures to app/shared/elite-locations.ts: where each boss stands, the easiest
 * way to each elite skill, and how long that walk is. Run it after scripts/import-elite-locations.py:
 *   node --import ./scripts/ts-hook.mjs scripts/import-elite-captures.ts <foogw.github.io checkout>
 * It takes only Foo's own work (THIRD-PARTY-NOTICES.md): which boss has which skill, encounter notes and
 * quest conditions stay ours. Location ids never change, because players' saved lists hold them.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ELITE_LOCATIONS } from "../app/shared/elite-locations.js";
import { eliteContinent, type EliteLocation } from "../app/shared/elite-skills.js";
import { travelDestination } from "../app/shared/travel-destinations.js";
import { guildWarsMapName } from "../app/shared/guild-wars-map-names.js";

const COMMIT = "024e9bee451bd197b06141c104db4447ee7ec021";
const HASHES = {
  "data/captures.js": "e13a95dc192db6432ea90ad5c3450040166e5e0e0f44836708f11581886298a7",
  "data/bosses.js": "dfdcbd794289b8977422c042eb0114e93e08c85fee3531c8bc71d18309baa7dc",
  "game/creatures.js": "622186f63572b34bbaa00bc4617e60f730483d5d0b98cd722a1cec7436e8e4c9",
  "game/maps.js": "c071d0cbfcb1ae24014b8f8cce6733934fe5dcac89e2277c0891b353b779167b",
};
const source = process.argv[2];
if (!source) throw new Error("Pass the path of a foogw.github.io checkout");
function read(file: keyof typeof HASHES): unknown {
  const bytes = readFileSync(path.join(source!, "docs", file));
  if (createHash("sha256").update(bytes).digest("hex") !== HASHES[file]) throw new Error(`Review the changed ${file} before importing`);
  return JSON.parse(bytes.toString("utf8").replace(/^const \w+ = /u, "").trim().replace(/;$/u, ""));
}
type Point = readonly [number, number];
type Spot = readonly [area: number, x: number, y: number, version?: string];
type Pick = Readonly<{ boss: number; area: number; from?: number; kind: "walk" | "mission" | "dungeon"; ranges?: number }>;
const { captures } = read("data/captures.js") as { captures: Record<string, readonly Pick[]> };
const { spots, patrols } = read("data/bosses.js") as { spots: Record<string, readonly Spot[]>; patrols: Record<string, string> };
const { creatures } = read("game/creatures.js") as { creatures: Record<string, { name: string; elites?: readonly number[] }> };
const { walks } = read("game/maps.js") as { walks: Record<string, number> };

/** His names carry a hint in brackets, and spell two bosses differently. */
const bossName = (name: string) => name.replace(/ \([^)]*\)$/u, "").replace("Kepkep", "Pekpek").normalize("NFKD")
  .replace(/[\p{M}’'`.\-,]/gu, "").toLowerCase().replace(/^the /u, "").trim();
/** He names the map a mission is played on; our list names its outpost. */
const MISSION_COPIES: Readonly<Record<number, number>> = { 261: 217, 520: 434, 524: 478 };
/** He lists this mission on the continent, but its spots are in the units of the underground map. */
const UNDERGROUND_UNITS: ReadonlySet<number> = new Set([520]);
const areaName = (mapId: number) => guildWarsMapName(MISSION_COPIES[mapId] ?? mapId).toLowerCase()
  .replace(/ outpost$| \(level 1\)$|^the /gu, "");
const sameArea = (a: number, b: number) => a === b || areaName(a) === areaName(b);
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

type Row = { -readonly [Key in keyof EliteLocation]: EliteLocation[Key] };
const rows: Row[] = ELITE_LOCATIONS.map(({ id, skillId, boss, mapId, region, points, note }) => ({ id, skillId, boss, mapId, region, points, note }));
const of = (skillId: number, boss: string, area: number) =>
  rows.filter((row) => row.skillId === skillId && bossName(row.boss) === bossName(boss) && sameArea(row.mapId, area));
const spotsOf = (boss: string, area: number, continent: number): Spot[] =>
  (spots[boss] ?? []).filter((spot) => sameArea(spot[0], area) && walks[spot[0]] === continent && !UNDERGROUND_UNITS.has(spot[0]) && spot[3] === undefined)
    // Areas that share a name can repeat a spot.
    .filter((spot, index, all) => all.findIndex((other) => other[1] === spot[1] && other[2] === spot[2]) === index);

// ---- the easiest ways, and the areas our list did not have for a boss it knows
const skipped: string[] = [];
const added: string[] = [];
let picks = 0;
for (const [id, ways] of Object.entries(captures)) for (const way of ways) {
  const skillId = Number(id); const { name } = creatures[way.boss]!;
  let found = of(skillId, name, way.area);
  if (!found.length) {
    const known = rows.find((row) => row.skillId === skillId && bossName(row.boss) === bossName(name));
    const region = rows.find((row) => row.mapId === way.area)?.region;
    if (!known || !region || way.kind !== "walk") { skipped.push(`${id} ${name} in ${guildWarsMapName(way.area)}`); continue; }
    const key = createHash("sha256").update(`${skillId}:${way.area}:${known.boss}:`).digest("hex").slice(0, 16);
    found = [{ id: key, skillId, boss: known.boss, mapId: way.area, region, points: [], note: null }];
    rows.push(...found); added.push(`${known.boss} in ${guildWarsMapName(way.area)}`);
  }
  picks += 1;
  // A mission and the area outside it can share a name. A mission is captured on its outpost's map, a walk in the area.
  const played = found.filter((row) => (travelDestination(row.mapId) !== null) === (way.kind === "mission"));
  for (const row of played.length ? played : found) row.capture = { from: way.from ?? null, kind: way.kind, ranges: way.ranges ?? null };
}

// ---- where the bosses stand
let moved = 0; let unchanged = 0; let loops = 0;
const done = new Set<Row>();
for (const [boss, { name, elites }] of Object.entries(creatures)) for (const skillId of elites ?? []) {
  for (const area of new Set((spots[boss] ?? []).map((spot) => spot[0]))) {
    const same = of(skillId, name, area).filter((row) => !done.has(row));
    if (!same.length) continue;
    const at = spotsOf(boss, area, eliteContinent(same[0]!.region)).map(([, x, y]): Point => [x, y]);
    if (!at.length) continue;
    for (const row of same) {
      // Two notes can split one boss's spots: each spot stays with the row that stood nearest to it.
      const own = same.length === 1 ? at : at.filter((point) => {
        const near = (entry: Row) => Math.min(Infinity, ...entry.points.map((other) => distance(point, other)));
        return same.every((entry) => near(row) <= near(entry));
      });
      if (!own.length) continue;
      const before = row.points;
      if (patrols[boss]) {
        const start = before[0] ?? own[0]!;
        row.points = [own.reduce((best, point) => distance(point, start) < distance(best, start) ? point : best)];
        row.loop = own; loops += 1;
      } else row.points = own;
      if (JSON.stringify(before) === JSON.stringify(row.points)) unchanged += 1; else moved += 1;
    }
    // The next creature with this name must not overwrite them.
    for (const row of same) if (row.points.length) done.add(row);
  }
}

const header = `/**
 * Reviewed capture locations from GWToolbox++ baaaf0de574b02008baa57a574625a99009cd5ac, with boss spots and the
 * easiest captures by Foo (Guild Wars Today, foogw.github.io ${COMMIT}).
 * Derived by scripts/import-elite-locations.py and scripts/import-elite-captures.ts; preserve the third-party notices.
 */
import type { EliteLocation } from "./elite-skills.js";

export const ELITE_LOCATIONS: readonly EliteLocation[] = [
`;
writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../app/shared/elite-locations.ts"),
  `${header}${rows.map((row) => `  ${JSON.stringify(row)},\n`).join("")}];\n`);
console.log(`${picks} picks, ${moved} bosses moved, ${unchanged} unchanged, ${loops} loops`);
console.log(`Added: ${added.join("; ")}\nNot used: ${skipped.join("; ")}`);
