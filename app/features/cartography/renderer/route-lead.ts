/**
 * Owns where the walking route leads and what the Compass panel says about it. The live game
 * answers for the area the player is in; route-areas.ts answers for every other area. Only ground
 * the kernel can search gets a walking target, so a place without a known way gets a direction and
 * never a line to the nearest ground. Pure: overlay.ts feeds it and paints the result.
 */
import { yearRoundMapId } from "../../../shared/festival-towns.js";
import type { WalkableTerrainRaster } from "./cartography-model.js";
import type { CartographyQuestMarker } from "./cartography-player-state.js";
import { GAME_UNITS_PER_MAP_UNIT } from "./map-projections.js";
import { routeAreaAt, routeExits, type RouteExit } from "./route-areas.js";
import { routeFrom, routeInMapUnits, type RouteTarget, type RouteView } from "./route-path.js";
import type { RouteDrawing } from "./route-paint.js";

type Point = Readonly<{ x: number; y: number }>;

/**
 * The point the player set, in continent map units. Every map of a continent shares these units,
 * so it outlives travel to the next area. A click within `slack` of walkable ground means that ground.
 */
export type RouteGoal = Readonly<{ continent: number; x: number; y: number; slack: number }>;

/** Where the player is: one area of one continent, its anchor in map units and its walkable ground. */
export type RouteArea = Readonly<{
  continent: number; mapId: number; areaEpoch: number; worldAnchor: Point; ground: WalkableTerrainRaster;
  /** A running mission. It shares its map id with its outpost, whose exits are not open in it. */
  mission: boolean;
}>;

export type RouteLead = Readonly<{
  /** Whose target it is: the point the player set, or the active quest. */
  kind: "own" | "quest";
  /**
   * `here`: the end is in this area. `exit`: the line leads to the first of `exits`. `unknown`: the
   * end is in an area without a known way. `unclear`: no single area is clear at the end.
   */
  state: "here" | "exit" | "unknown" | "unclear";
  /** What to search in this area; null when only the direction is known. */
  target: RouteTarget | null;
  /** The point or quest marker itself, in continent map units. */
  end: Point;
  exits: readonly RouteExit[];
  /** The lead to take when the ground of this area at the end turns out to be out of reach. */
  otherwise: RouteLead | null;
}>;

/** This close to the point, along the line and straight, the player has arrived. */
export const ROUTE_ARRIVE_UNITS = 250;
/** A quest marker or exit stands in a doorway or on a ledge, so ground this near it counts as its place. */
const ROUTE_DOORWAY_UNITS = 1_200;
/** The player is at the quest within this distance of its marker. */
const ROUTE_QUEST_UNITS = 375;

/** A point of an area's game units in continent map units. */
function onMap(point: Point, anchor: Point): Point {
  return { x: anchor.x + point.x / GAME_UNITS_PER_MAP_UNIT, y: anchor.y - point.y / GAME_UNITS_PER_MAP_UNIT };
}

/** A point of the continent as this area's search target. */
function targetIn(area: RouteArea, point: Point, near: number): RouteTarget {
  return Object.freeze({
    mapId: area.mapId, areaEpoch: area.areaEpoch, near,
    x: (point.x - area.worldAnchor.x) * GAME_UNITS_PER_MAP_UNIT,
    y: (area.worldAnchor.y - point.y) * GAME_UNITS_PER_MAP_UNIT,
  });
}

/** The walkable place nearest to `point` within `slack` map units: the point itself when it is on ground. */
function groundNear(ground: WalkableTerrainRaster, point: Point, slack: number): Point | null {
  const size = ground.mapUnitsPerPixel;
  const column = (point.x - ground.mapLeft) / size, row = (point.y - ground.mapTop) / size;
  const walkable = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= ground.width || y >= ground.height) return false;
    const index = y * ground.width + x;
    return ((ground.words[index >>> 5]! >>> (index & 31)) & 1) === 1;
  };
  if (walkable(Math.floor(column), Math.floor(row))) return point;
  const reach = slack / size;
  let best = reach, found: Point | null = null;
  for (let y = Math.floor(row - reach); y <= row + reach; y += 1) {
    for (let x = Math.floor(column - reach); x <= column + reach; x += 1) {
      const away = Math.hypot(x + 0.5 - column, y + 0.5 - row);
      if (away > best || !walkable(x, y)) continue;
      best = away;
      found = { x: ground.mapLeft + (x + 0.5) * size, y: ground.mapTop + (y + 0.5) * size };
    }
  }
  return found;
}

/** Where the player's own point leads from this area; null on another continent. */
export function ownLead(goal: RouteGoal, area: RouteArea): RouteLead | null {
  if (goal.continent !== area.continent) return null;
  const lead = (state: RouteLead["state"], rest: Partial<RouteLead> = {}): RouteLead =>
    Object.freeze({ kind: "own", state, target: null, end: goal, exits: [], otherwise: null, ...rest });
  const here = (end: Point, otherwise: RouteLead | null): RouteLead =>
    lead("here", { end, target: targetIn(area, end, ROUTE_ARRIVE_UNITS), otherwise });

  const there = routeAreaAt(goal.continent, goal.x, goal.y);
  const own = yearRoundMapId(area.mapId);
  const exits = area.mission || there === null || there === own ? null : routeExits(area.mapId, there);
  const exit = exits?.[0] === undefined ? null
    : lead("exit", { exits, target: targetIn(area, exits[0], ROUTE_DOORWAY_UNITS) });
  // An outpost holds ground of the area outside its gate that nobody can walk to from inside, so
  // when this ground is out of reach the exit is the way.
  if (groundNear(area.ground, goal, 0) !== null) return here(goal, exit);
  if (exit !== null) return exit;
  const near = groundNear(area.ground, goal, goal.slack);
  if (near !== null) return here(near, null);
  if (there === own) return here(goal, null);
  return lead(there === null ? "unclear" : "unknown");
}

/** Where the active quest leads; the client sets its marker in the units of the map it was read in. */
export function questLead(quest: CartographyQuestMarker, area: RouteArea): RouteLead | null {
  if (quest.mapId !== area.mapId) return null;
  const end = onMap(quest, area.worldAnchor);
  return Object.freeze({ kind: "quest", state: "here", target: targetIn(area, end, ROUTE_DOORWAY_UNITS), end, exits: [], otherwise: null });
}

/** Whether the player stands at the active quest itself, not at the exit toward it. */
export function atQuest(quest: CartographyQuestMarker, player: Point): boolean {
  return quest.here && Math.hypot(quest.x - player.x, quest.y - player.y) <= ROUTE_QUEST_UNITS;
}

/** Whether the player has arrived at their own point. */
export function arrived(lead: RouteLead, view: RouteView | null, player: Point): boolean {
  if (lead.kind !== "own" || lead.state !== "here" || lead.target === null || !view?.path.reached) return false;
  const left = (view.path.lengths.at(-1) ?? 0) - view.along;
  // Both: a wall between the player and the point makes the straight distance short, not the way.
  return left <= ROUTE_ARRIVE_UNITS * 2
    && Math.hypot(lead.target.x - player.x, lead.target.y - player.y) <= ROUTE_ARRIVE_UNITS;
}

/**
 * What one surface draws. Solid is ground the player can walk, dotted is a direction only. `along`
 * is how much of the line to leave out, and `onward` adds the later areas (the World Map).
 */
export function drawRoute(input: Readonly<{
  lead: RouteLead; view: RouteView | null; along: number; player: Point; area: RouteArea; onward: boolean; version: string;
}>): RouteDrawing {
  const { lead, view, area } = input;
  const ring = lead.kind === "own" ? lead.end : null;
  const solid = view === null ? new Float32Array(0) : routeInMapUnits(routeFrom(view.path, input.along), area.worldAnchor);
  const dotted: Point[] = [];
  const stops: Point[] = [];
  if (lead.target === null) dotted.push(onMap(input.player, area.worldAnchor), lead.end);
  else if (view !== null) {
    if (!view.path.reached) dotted.push({ x: solid.at(-2)!, y: solid.at(-1)! }, lead.exits[0] ?? lead.end);
    if (lead.state === "exit" && input.onward) {
      if (dotted.length === 0) dotted.push(lead.exits[0]!);
      dotted.push(...lead.exits.slice(1), lead.end);
      stops.push(...lead.exits);
    }
  }
  return Object.freeze({
    version: input.version, solid, ring, stops,
    dotted: Float32Array.from(dotted.flatMap(({ x, y }) => [x, y])),
  });
}

const HINT = "Right-click the Mission Map or World Map to set a point.";
const DIRECTION = "The dotted line shows the direction only.";

export type RouteStatus = Readonly<{
  lead: RouteLead | null;
  /** Null while this area has not been searched, or the search had no answer yet. */
  reached: boolean | null;
  /** The player has set a point, even while the map is not ready to lead to it. */
  ownPoint: boolean;
  atQuest: boolean;
  /** Follow quest is on, and the quest has a marker. */
  following: boolean;
  quest: boolean;
  /** The name of the area behind the first exit. */
  nextArea: string;
}>;

/** What the Compass panel says about the route, most important line first. */
export function routeWords({ lead, reached, ownPoint, atQuest: there, following, quest, nextArea }: RouteStatus): readonly string[] {
  if (lead === null && ownPoint) return ["Waiting for the map."];
  // The game gives no marker without a quest, and for some quests.
  if (lead === null) return following ? ["No quest marker to follow.", HINT] : [HINT];
  if (there) return ["You are at your quest."];
  const own = lead.kind === "own";
  const after = own && following && quest ? ["Your quest continues afterwards."] : [];
  if (lead.state === "unclear") return ["It is not clear which area this is.", DIRECTION, ...after];
  if (lead.state === "unknown") return ["The way to this area is not known.", DIRECTION, ...after];
  if (reached === null) return [`Looking for the way to your ${own ? "point" : "quest"}.`, ...after];
  if (reached === false) return [`No walkable way to your ${own ? "point" : "quest"}.`, DIRECTION, ...after];
  return [
    own ? "Leads to your point." : "Leads to your active quest.",
    ...(lead.state === "exit" ? [`Next area: ${nextArea}.`] : []),
    ...after,
  ];
}
