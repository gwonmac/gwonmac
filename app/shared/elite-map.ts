/**
 * The presentation-only map boundary consumed by the embedded Elite Skills UI.
 * Native observers, drawing, and pointer ownership remain renderer-owned; no
 * memory address crosses this contract.
 */
import type { ToolboxObservation } from "./builds/live-party.js";
import type { TravelCharacterKey } from "./travel-history.js";
import type { UnlockedOutpost } from "./game-progress.js";
import type { EliteMapHit, EliteMarkerScene } from "./elite-map-scene.js";
export type EliteMapSurface = Readonly<{
  box: Readonly<{ left: number; top: number; width: number; height: number }>;
  transform: Readonly<{ a: number; b: number; c: number; d: number; e: number; f: number }>;
}>;
export type EliteMapView = Readonly<{
  world: (EliteMapSurface & Readonly<{ continent: number }>) | null;
  mission: Readonly<{ box: EliteMapSurface["box"]; transform: EliteMapSurface["transform"] | null }> | null;
  mapId: number | null;
  /** The character stands in an outpost. A mission shares its map id with its outpost, and its bosses are not there. */
  inOutpost: boolean;
  characterKey: TravelCharacterKey | null;
  observation: ToolboxObservation;
  missionMarkers: boolean;
  /** Outposts this character can travel to; null while the game has not reported them. */
  outposts: readonly UnlockedOutpost[] | null;
  /** Travel is on, so the planner may offer a trip. */
  canTravel: boolean;
}>;
export const EMPTY_ELITE_MAP: EliteMapView = Object.freeze({
  world: null, mission: null, mapId: null, inOutpost: false, characterKey: null,
  observation: Object.freeze({ status: "waiting" }), missionMarkers: true, outposts: null, canTravel: false,
});
/** What the planner needs from its host besides tracking storage. */
export type EliteMapHost = Readonly<{
  /** Receives the markers to draw whenever the planner's choice changes. */
  present(scene: EliteMarkerScene): void;
  /** One trip the player clicked; rejects with a sentence to show, or an AbortError when they stay. */
  travel(mapId: number): Promise<void>;
}>;
export type EliteMapHandle = Readonly<{
  update(view: EliteMapView): void;
  /** The host's pointer hit on a drawn marker, or null when it leaves. */
  pointer(hit: EliteMapHit | null): void;
  activate(hit: EliteMapHit): void;
  find(skillId: number): void;
  /** Escape: one level back, and out of the planner from its first level. */
  back(): void;
  close(): void;
  dispose(): void;
}>;
