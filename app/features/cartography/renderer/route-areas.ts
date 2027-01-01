/**
 * Owns what the walking route knows about other areas: which area a point on a World Map clearly
 * means, and the exits that lead from one area to another. The table is generated
 * (route-area-data.ts); a place it is not sure about has no answer, never a guess.
 */
import { yearRoundMapId } from "../../../shared/festival-towns.js";
import { ROUTE_AREA_CELL, ROUTE_AREA_TABLES, ROUTE_EXITS } from "./route-area-data.js";

/** One doorway on the way: where it is, in continent map units, and the area behind it. */
export type RouteExit = Readonly<{ to: number; x: number; y: number }>;

/** The map id of the area at a point in continent map units, or null where none is clear. */
export function routeAreaAt(continent: number, x: number, y: number): number | null {
  const table = ROUTE_AREA_TABLES.find((candidate) => candidate.continent === continent);
  if (table === undefined) return null;
  const column = Math.floor((x - table.x0) / ROUTE_AREA_CELL);
  const row = Math.floor((y - table.y0) / ROUTE_AREA_CELL);
  if (!(column >= 0 && row >= 0 && column < table.width && row < table.height)) return null;
  // Asked once per point and area, so the runs are read in place instead of kept unpacked.
  const cell = row * table.width + column;
  const runs = atob(table.runs);
  let at = 0;
  const next = (): number => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = runs.charCodeAt(at++);
      value |= (byte & 127) << shift;
      if (byte < 128) return value;
    }
  };
  for (let passed = 0; at < runs.length;) {
    const index = next();
    passed += next();
    if (passed > cell) return index === 0 ? null : table.ids[index - 1] ?? null;
  }
  return null;
}

/**
 * The exits to take from one area to another, through the fewest areas; null without a known way.
 * A festival town has the exits of the town it stands for.
 */
export function routeExits(mapId: number, to: number): readonly RouteExit[] | null {
  const from = yearRoundMapId(mapId);
  const reached = new Set([from]);
  let ways: { area: number; exits: readonly RouteExit[] }[] = [{ area: from, exits: [] }];
  while (ways.length > 0) {
    const further: typeof ways = [];
    for (const { area, exits } of ways) {
      if (area === to) return exits;
      for (const [start, next, x, y] of ROUTE_EXITS) {
        if (start !== area || reached.has(next)) continue;
        reached.add(next);
        further.push({ area: next, exits: [...exits, { to: next, x, y }] });
      }
    }
    ways = further;
  }
  return null;
}
