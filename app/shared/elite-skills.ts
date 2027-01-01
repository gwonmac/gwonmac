/**
 * Owns capture-location meaning and the player's bounded tracking choices.
 * Learned skills remain live observations, never a second saved completion ledger.
 */
import { isTravelCharacterKey, type TravelCharacterKey } from "./travel-history.js";
import { PROFESSIONS } from "./builds/heroes.js";
import type { Profession } from "./builds/library.js";

export const ELITE_REGIONS = ["Tyria", "Cantha", "Elona", "Eye of the North"] as const;
export type EliteRegion = typeof ELITE_REGIONS[number];
export type EliteProfessionFilter = Readonly<{ kind: "all" | "mine" }>
  | Readonly<{ kind: "custom"; values: readonly Profession[] }>;
/** Which learned status the planner lists: not yet learned, learned, or both. */
export const ELITE_LEARNED_FILTERS = ["missing", "learned", "any"] as const;
export type EliteLearnedFilter = typeof ELITE_LEARNED_FILTERS[number];
export type EliteViewPreferences = Readonly<{
  professions: EliteProfessionFilter;
  learned: EliteLearnedFilter;
  /** "tracked" is My list. */
  mode: "browse" | "tracked";
  panelOpen: boolean;
}>;
export const DEFAULT_ELITE_VIEW: EliteViewPreferences = Object.freeze({
  professions: Object.freeze({ kind: "mine" }), learned: "missing", mode: "browse", panelOpen: false,
});
export type EliteLocation = Readonly<{
  id: string;
  skillId: number;
  boss: string;
  mapId: number;
  region: EliteRegion;
  /** Absolute world-map coordinates. Empty means no usable boss position. */
  points: readonly (readonly [number, number])[];
  note: string | null;
  /** Foo's reviewed easy way to this boss; absent when another boss is the easier one. */
  capture?: EliteCapture;
  /** The boss walks this closed loop, in order; `points` then holds the one place to mark. */
  loop?: readonly (readonly [number, number])[];
}>;
export type EliteCapture = Readonly<{
  /** The outpost the walk starts from; null for a mission or dungeon, which starts at itself. */
  from: number | null;
  kind: "walk" | "mission" | "dungeon";
  /** The way in compass ranges, past every place the boss may be; null when not measured. */
  ranges: number | null;
}>;
export type EliteTracking = Readonly<{
  /** My list: the skills this character wants to capture, in the order they were added. */
  skills: readonly number[];
  /** The bosses the player chose over the suggested one: at most one for each skill on the list. */
  bosses: readonly string[];
  view: EliteViewPreferences;
}>;
export const EMPTY_ELITE_TRACKING: EliteTracking = Object.freeze({
  skills: Object.freeze([]), bosses: Object.freeze([]), view: DEFAULT_ELITE_VIEW,
});
export type EliteChange =
  | Readonly<{ kind: "track" | "remove"; skillId: number }>
  /** Chooses the boss to capture a skill from, and puts the skill on the list. */
  | Readonly<{ kind: "boss"; locationId: string }>
  | Readonly<{ kind: "view"; view: EliteViewPreferences }>;
export type EliteUpdate = Readonly<{ characterKey: TravelCharacterKey; change: EliteChange }>;

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Elite tracking must be an object");
  }
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !(key in value))) {
    throw new TypeError("Elite tracking contains unexpected fields");
  }
}
function parseProfessions(value: unknown): EliteProfessionFilter {
  const filter = object(value);
  if (filter.kind === "all" || filter.kind === "mine") {
    exact(filter, ["kind"]);
    return Object.freeze({ kind: filter.kind });
  }
  if (filter.kind !== "custom") throw new TypeError("Invalid profession filter");
  exact(filter, ["kind", "values"]);
  if (!Array.isArray(filter.values) || filter.values.length > 10
    || !filter.values.every((value: unknown): value is Profession => typeof value === "string" && Object.hasOwn(PROFESSIONS, value))
    || new Set(filter.values).size !== filter.values.length) throw new TypeError("Invalid professions");
  return Object.freeze({ kind: "custom", values: Object.freeze([...filter.values]) });
}
export function parseEliteView(value: unknown): EliteViewPreferences {
  const input = object(value);
  let professions = parseProfessions(input.professions);
  let learned = ELITE_LEARNED_FILTERS.find((filter) => filter === input.learned);
  if ("panelOpen" in input && "focusedSkill" in input) {
    // Files before My list also hold a search, region, focus and panel height, which the planner
    // no longer keeps. Their default was every class, so "all" was never a choice.
    if (professions.kind === "all") professions = DEFAULT_ELITE_VIEW.professions;
    if (typeof input.hideLearned === "boolean") learned = input.hideLearned ? "missing" : "any";
  } else exact(input, ["professions", "learned", "mode", "panelOpen"]);
  if (learned === undefined || typeof input.panelOpen !== "boolean"
    || (input.mode !== "browse" && input.mode !== "tracked")) throw new TypeError("Invalid map preferences");
  return Object.freeze({ professions, learned, mode: input.mode, panelOpen: input.panelOpen });
}
export function parseEliteCharacter(value: unknown): Readonly<{ characterKey: TravelCharacterKey }> {
  const input = object(value);
  exact(input, ["characterKey"]);
  if (!isTravelCharacterKey(input.characterKey)) throw new TypeError("Character is unavailable");
  return { characterKey: input.characterKey };
}
export function parseEliteUpdate(value: unknown): EliteUpdate {
  const input = object(value);
  exact(input, ["characterKey", "change"]);
  const { characterKey } = parseEliteCharacter({ characterKey: input.characterKey });
  const change = object(input.change);
  if (change.kind === "view") {
    exact(change, ["kind", "view"]);
    return { characterKey, change: { kind: "view", view: parseEliteView(change.view) } };
  }
  if (change.kind === "track" || change.kind === "remove") {
    exact(change, ["kind", "skillId"]);
    if (typeof change.skillId !== "number" || !Number.isSafeInteger(change.skillId)
      || change.skillId < 1 || change.skillId > 10_000) throw new TypeError("Invalid skill");
    return { characterKey, change: { kind: change.kind, skillId: change.skillId } };
  }
  if (change.kind === "boss") {
    exact(change, ["kind", "locationId"]);
    if (typeof change.locationId !== "string" || !/^[a-f0-9]{16}$/u.test(change.locationId)) throw new TypeError("Invalid capture location");
    return { characterKey, change: { kind: "boss", locationId: change.locationId } };
  }
  throw new TypeError("Unknown tracking action");
}
export function parseEliteTracking(value: unknown, locations: readonly EliteLocation[]): EliteTracking {
  const input = object(value);
  // Files before My list hold one target boss as `activeLocation`; the oldest also hold a
  // per-character missionMap switch and may have no view. Each loads and is rewritten on the next save.
  const legacy = "activeLocation" in input;
  exact(input, ["skills", legacy ? "activeLocation" : "bosses", ...("view" in input ? ["view"] : []),
    ...(legacy && "missionMap" in input ? ["missionMap"] : [])]);
  const view = "view" in input ? parseEliteView(input.view) : DEFAULT_ELITE_VIEW;
  const known = new Set(locations.map((location) => location.skillId));
  if (!Array.isArray(input.skills) || input.skills.length > known.size
    || input.skills.some((id: unknown) => typeof id !== "number" || !known.has(id))
    || new Set(input.skills).size !== input.skills.length) throw new TypeError("Invalid tracking choices");
  const skills: number[] = input.skills.map(Number);
  const bosses: unknown = legacy ? input.activeLocation === null ? [] : [input.activeLocation] : input.bosses;
  if (!Array.isArray(bosses)) throw new TypeError("Invalid bosses");
  const chosen = bosses.map((id: unknown) => locations.find((location) => location.id === id));
  if (chosen.some((location) => !location || !skills.includes(location.skillId))
    || new Set(chosen.map((location) => location?.skillId)).size !== chosen.length) {
    throw new TypeError("A chosen boss must belong to its own listed skill");
  }
  return Object.freeze({ skills: Object.freeze(skills), bosses: Object.freeze(bosses.map(String)), view });
}
export function changeEliteTracking(
  current: EliteTracking, change: EliteChange, locations: readonly EliteLocation[],
): EliteTracking {
  if (change.kind === "view") return { ...current, view: parseEliteView(change.view) };
  const location = change.kind === "boss" ? locations.find((entry) => entry.id === change.locationId) : null;
  const skillId = change.kind === "boss" ? location?.skillId : change.skillId;
  if (skillId === undefined || !locations.some((entry) => entry.skillId === skillId)) throw new TypeError("Unknown capture skill");
  if (change.kind === "track") return { ...current, skills: [...new Set([...current.skills, skillId])] };
  const bosses = current.bosses.filter((id) => locations.find((entry) => entry.id === id)?.skillId !== skillId);
  return change.kind === "boss"
    ? { ...current, skills: [...new Set([...current.skills, skillId])], bosses: [...bosses, change.locationId] }
    : { ...current, skills: current.skills.filter((id) => id !== skillId), bosses };
}

export function eliteContinent(region: EliteRegion): number {
  return region === "Cantha" ? 2 : region === "Elona" ? 4 : 0;
}
export function eliteLearned(
  skillId: number, observed: Readonly<{ knownThrough: number; unlocked: ReadonlySet<number> }> | null,
): "learned" | "not-learned" | "unknown" {
  if (!observed || skillId >= observed.knownThrough) return "unknown";
  return observed.unlocked.has(skillId) ? "learned" : "not-learned";
}
