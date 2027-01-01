/**
 * Decides where to capture an elite skill: which boss is the easiest, which outpost is nearest,
 * what the player must know first, and the order in which a list of skills is done.
 * It reads the reviewed capture locations and the outposts this character unlocked; the
 * planner only draws the answers. Foo's reviewed captures decide first; a straight line from the
 * nearest outpost stands in where he has none, or where the character cannot start from his outpost.
 */
import { ELITE_LOCATIONS } from "./elite-locations.js";
import { eliteContinent, type EliteLocation } from "./elite-skills.js";
import { nearestOutpost, type UnlockedOutpost } from "./game-progress.js";
import { guildWarsMapName } from "./guild-wars-map-names.js";
import { TRAVEL_DESTINATIONS, travelDestination } from "./travel-destinations.js";

/** One boss with the way to it. */
export type EliteRoute = Readonly<{
  location: EliteLocation;
  area: string;
  /** The character is in this boss's area now. */
  here: boolean;
  /** Where the walk starts; null while outposts are unknown, or when none is unlocked there. */
  outpost: UnlockedOutpost | null;
  /** The name of the place `minutes` counts from; empty when the walk was not measured from here. */
  start: string;
  /** The measured walk at normal speed, without the fights; null when unknown. */
  minutes: number | null;
  /** The reviewed start of an easier walk that this character cannot use yet, or that no map travel reaches. */
  easierFrom: string;
  /** What could stop the capture, in a few words; empty when nothing is known to. */
  caveat: string;
  /** Lower is easier: the walk, plus a charge for a boss that may not be there. */
  effort: number;
}>;
/** One walk: every route shares an area, easiest first. */
export type EliteStop = Readonly<{ mapId: number; area: string; here: boolean; outpost: UnlockedOutpost | null; routes: readonly EliteRoute[] }>;

const BY_SKILL = new Map<number, EliteLocation[]>();
for (const location of ELITE_LOCATIONS) BY_SKILL.set(location.skillId, [...BY_SKILL.get(location.skillId) ?? [], location]);

/** Charges in world-map units, the unit of the walk itself. */
const COST = { unknownWalk: 5_000, impossible: 50_000, quest: 8_000, level: 1_500, mission: 1_200, rare: 500, unreviewed: 1_500 } as const;
/** Compass ranges (5,000 game units) in world-map units (96), and in minutes at the normal 288 units a second. */
const RANGE = { map: 5_000 / 96, minutes: 5_000 / 288 / 60 } as const;
/** A walk is this much longer than the straight line, from the reviewed walks. */
const DETOUR = 1.2;
/** Every boss of the current area comes before every boss elsewhere. */
const HERE = -1_000;

export function eliteAreaName(mapId: number): string {
  // A dungeon's first level names the dungeon; the boss's note says which level.
  return travelDestination(mapId)?.name ?? guildWarsMapName(mapId).replace(/ \(Level \d\)$/u, "");
}
const destinationNames = new Set(TRAVEL_DESTINATIONS.map((destination) => destination.name));

type Conditions = Readonly<{ impossible: boolean; quest: boolean; rare: boolean; level: boolean; mission: boolean }>;
/** The reviewed notes are free text; these are the phrases that change whether the boss is there. */
function conditions(location: EliteLocation): Conditions {
  const note = location.note ?? "";
  return {
    impossible: /impossible to capture/iu.test(note),
    quest: /\bonly (?:during|if|after|before)\b|^during "/iu.test(note),
    rare: /not always|doesn't always|rare spawn|will appear|(?:two|three) bosses|only one boss/iu.test(note),
    level: /^(?:level|(?:about )?(?:one|two|three|four|\d[\d-]*) on level)\b/iu.test(note),
    // A mission shares its name with its outpost. "Not during …" marks the area outside the mission.
    mission: !/^not during/iu.test(note) && destinationNames.has(eliteAreaName(location.mapId)),
  };
}
function caveatOf(location: EliteLocation, found: Conditions, here: boolean): string {
  const firstLine = (location.note ?? "").split("\n")[0]!.trim().replace(/\.$/u, "");
  if (found.impossible) return "Can’t be captured here";
  if (found.quest) return firstLine.length <= 90 ? firstLine : "Only under special conditions";
  if (!location.points.length && !found.level) return location.capture ? "Not marked on the map" : "Position unknown";
  if (found.rare) return "May not be there";
  if (found.level) return `Dungeon, ${firstLine.charAt(0).toLowerCase()}${firstLine.slice(1)}`;
  return found.mission && !here ? "During a mission" : "";
}

export type EliteRoutes = Readonly<{
  of(location: EliteLocation): EliteRoute;
  /** Every boss of a skill, easiest first. */
  bosses(skillId: number): readonly EliteRoute[];
  /** The boss the player chose for this skill, or the easiest one. */
  best(skillId: number, chosen?: readonly string[]): EliteRoute | null;
}>;

export function createEliteRoutes(input: Readonly<{ mapId: number | null; inOutpost?: boolean; outposts: readonly UnlockedOutpost[] | null }>): EliteRoutes {
  const { mapId, inOutpost = false, outposts } = input;
  const routes = new Map<string, EliteRoute>();
  const sorted = new Map<number, readonly EliteRoute[]>();
  // Without outposts, the area the character is in stands in for the start of every walk.
  const current = ELITE_LOCATIONS.find((location) => location.mapId === mapId && location.points.length);
  const of = (location: EliteLocation): EliteRoute => {
    const known = routes.get(location.id);
    if (known) return known;
    const area = eliteAreaName(location.mapId);
    const here = location.mapId === mapId && !inOutpost;
    const point = location.points[0];
    const continent = eliteContinent(location.region);
    const { capture } = location;
    const reviewed = capture?.from == null ? null : outposts?.find((entry) => entry.mapId === capture.from) ?? null;
    // A mission starts in its own outpost, wherever its bosses stand.
    const outpost = reviewed ?? outposts?.find((entry) => entry.mapId === location.mapId || entry.name === area)
      ?? (outposts && point ? nearestOutpost(outposts, { continent, x: point[0], y: point[1] }) : null);
    // Without outposts the reviewed start still says where to go.
    const measured = capture && (capture.from === null || reviewed || outposts === null) ? capture.ranges : null;
    const from = outpost ?? (outposts === null && current && eliteContinent(current.region) === continent
      ? { x: current.points[0]![0], y: current.points[0]![1] } : null);
    const found = conditions(location);
    const walk = measured !== null ? measured * RANGE.map
      : from && point ? Math.hypot(point[0] - from.x, point[1] - from.y) * DETOUR : COST.unknownWalk;
    const effort = here && !found.quest && !found.impossible ? HERE + (found.rare ? 100 : 0)
      : walk + (capture ? 0 : COST.unreviewed)
        + (Object.keys(found) as (keyof Conditions)[]).reduce((sum, key) => sum + (found[key] ? COST[key] : 0), 0);
    const route = Object.freeze({ location, area, here, outpost, caveat: caveatOf(location, found, here), effort,
      start: measured === null ? "" : capture!.from === null ? area : eliteAreaName(capture!.from),
      minutes: measured === null || here ? null : Math.max(1, Math.round(measured * RANGE.minutes)),
      easierFrom: outposts && capture?.from != null && !reviewed ? eliteAreaName(capture.from) : "" });
    routes.set(location.id, route);
    return route;
  };
  const bosses = (skillId: number) => {
    let list = sorted.get(skillId);
    if (!list) { list = (BY_SKILL.get(skillId) ?? []).map(of).sort((a, b) => a.effort - b.effort); sorted.set(skillId, list); }
    return list;
  };
  return Object.freeze({ of, bosses, best(skillId: number, chosen: readonly string[] = []) {
    const list = bosses(skillId);
    return list.find((route) => chosen.includes(route.location.id)) ?? list[0] ?? null;
  } });
}

/** Groups routes into stops: the named continent first, then the shortest walk. */
export function eliteStops(routes: readonly EliteRoute[], firstContinent: number): readonly EliteStop[] {
  const areas = new Map<number, EliteRoute[]>();
  for (const route of routes) areas.set(route.location.mapId, [...areas.get(route.location.mapId) ?? [], route]);
  const far = (stop: EliteStop) => { const continent = eliteContinent(stop.routes[0]!.location.region); return continent === firstContinent ? -1 : continent; };
  return [...areas].map(([mapId, list]): EliteStop => {
    const ordered = [...list].sort((a, b) => a.effort - b.effort);
    const first = ordered[0]!;
    return { mapId, area: first.area, here: first.here, outpost: first.outpost, routes: ordered };
  }).sort((a, b) => far(a) - far(b) || a.routes[0]!.effort - b.routes[0]!.effort);
}
