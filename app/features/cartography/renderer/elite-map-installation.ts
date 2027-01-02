/**
 * Owns Elite Skills against the certified Maps lifetime and existing input boundary.
 * It reads scalar map projections, draws the planner's markers inside the native
 * maps, and claims only marker presses on a map the game routes the pointer to.
 * It sends no map or gameplay command; a trip goes through Travel's link.
 */
import { isTravelCharacterKey } from "../../../shared/travel-history.js";
import { featureRegionAllowsRequest } from "../../../shared/feature-contracts.js";
import type { UnlockedOutpost } from "../../../shared/game-progress.js";
import { featureLinks } from "../../../renderer/feature-links.js";
import { yearRoundMapId } from "../../../shared/festival-towns.js";
import type { ToolboxObservation } from "../../../shared/builds/live-party.js";
import type { EliteMapHandle } from "../../../shared/elite-map.js";
import type { CompanionPlayRegionState } from "../../../renderer/companion-play-region-snapshot.js";
import { createCartographyContextReader } from "./context-observer.js";
import { createCompassFrameReader, createMissionMapFrameReader, createWorldMapFrameReader } from "./frame-observer.js";
import { createWorldMapAnchorReader } from "./world-map-anchor-observer.js";
import { eliteMapSurfaces } from "./elite-map-projection.js";
import { loadToolsBundle } from "../../../renderer/tools-bundle.js";
import { ensureToolsStylesheet } from "../../../renderer/tools-stylesheet.js";
import { requireToolsApi } from "../../../renderer/tools-native-api.js";
import { createNonActivatingSurface, isolateFromGame } from "../../../renderer/non-activating-surface.js";
import { createEliteMapGraphics } from "./elite-map-graphics.js";
import { EMPTY_ELITE_SCENE, type PlacedEliteMarker } from "../../../shared/elite-map-scene.js";
import { installEliteMapPointer, type EliteMapPointerSurface } from "../../../shared/ui/elite-map-pointer.js";
export function createEliteMapInstallation(options: {
  exports: WebAssembly.Exports;
  state(): Readonly<{ region: CompanionPlayRegionState; observation: ToolboxObservation; onWorldMap: boolean;
    outposts: readonly UnlockedOutpost[] | null }>;
}) {
  let enabled = false;
  let disposed = false;
  let pending = false;
  let frame = 0;
  let app: EliteMapHandle | null = null;
  let cleanup: (() => void) | null = null;
  let requestedSkill: number | null = null;
  const context = createCartographyContextReader(options.exports);
  const compass = createCompassFrameReader(options.exports);
  const mission = createMissionMapFrameReader(options.exports);
  const anchor = createWorldMapAnchorReader(options.exports);
  const world = createWorldMapFrameReader(options.exports);
  const links = featureLinks("eliteSkills");
  async function travel(mapId: number) {
    if ((await links.travel?.toOutpost(mapId) ?? "unavailable") === "unavailable") throw new Error("Travel is unavailable here");
  }
  async function mount() {
    if (pending || app || !enabled || disposed) return;
    pending = true;
    let remove: (() => void) | null = null;
    try {
      const canvas = document.getElementById("canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return;
      const bundle = await loadToolsBundle();
      if (disposed || !enabled) return;
      ensureToolsStylesheet(document);
      const root = document.createElement("div");
      root.id = "elite-skills-host";
      document.body.append(root);
      const surface = window.gwSurfaces.register({ root, priority: 4, dismiss: () => app?.close(), escape: () => app?.back() });
      const input = createNonActivatingSurface(root, () => canvas);
      isolateFromGame(root);
      root.addEventListener("pointerdown", () => surface.raise(), true);
      remove = () => { surface.dispose(); input.dispose(); root.remove(); };
      const releaseHost = remove;
      const graphics = createEliteMapGraphics(options.exports, document);
      remove = () => { try { graphics.dispose(); } finally { releaseHost(); } };
      const within = options.exports.gwonmac_map_pointer_within;
      const owns = (frameId: number) => typeof within === "function" && within(frameId) === 1;
      let scene = EMPTY_ELITE_SCENE;
      let targets: EliteMapPointerSurface[] = [];
      const pointer = installEliteMapPointer({ view: window, accepts: (target) => target === canvas,
        surfaces: () => targets, hover: (hit) => app?.pointer(hit), activate: (hit) => app?.activate(hit) });
      remove = () => { pointer.dispose(); try { graphics.dispose(); } finally { releaseHost(); } };
      app = bundle.mountEliteSkills(root, { nativeApi: requireToolsApi(), onOpenChange: (open) => {
        surface.setOpen(open);
        if (open && document.pointerLockElement) document.exitPointerLock();
        input.releaseKeyboard();
      }, present: (next) => { scene = next; },
      travel });
      cleanup = remove;
      let lastView = "";
      let lastOutposts: readonly UnlockedOutpost[] | null = null;
      let lastParty = "";
      let lastCharacter = "";
      let observed: ToolboxObservation = { status: "waiting" };
      let nextPartyPoll = 0;
      const render = () => {
        if (!app || !enabled || disposed) return;
        const { region, observation, onWorldMap, outposts } = options.state();
        const ready = region.status === "ready" && featureRegionAllowsRequest("cartography", region.playRegion);
        const mapId = ready ? region.mapId : null;
        const now = performance.now();
        const character = ready ? `${region.characterKey}:${region.mapId}` : "";
        if (character !== lastCharacter) {
          observed = { status: "waiting" }; lastParty = ""; nextPartyPoll = 0; lastCharacter = character;
        }
        if (!ready) { observed = { status: "waiting" }; lastParty = ""; }
        else if (now >= nextPartyPoll) {
          const identity = JSON.stringify([region.characterKey, region.mapId, observation.status,
            observation.partyObserved, observation.party?.characterSkills,
            observation.party?.slots?.[0]?.professions]);
          if (identity !== lastParty) { lastParty = identity; observed = observation; }
          nextPartyPoll = now + 200;
        }
        const before = context?.refresh() ? context.snapshot() : null;
        const missionFrame = ready ? mission?.snapshot() ?? null : null;
        const worldFrame = ready ? world?.snapshot() ?? null : null;
        const canvasBox = canvas.getBoundingClientRect();
        const surfaces = eliteMapSurfaces({ context: before, mapId, anchor: ready ? anchor?.snapshot() ?? null : null, onWorldMap, compass: ready ? compass?.snapshot() ?? null : null,
          mission: missionFrame, world: worldFrame, canvas: canvasBox });
        const after = context?.snapshot();
        const stable = before && after && before.sequence === after.sequence;
        const next = { ...(stable ? surfaces : { world: null, mission: null }), mapId: mapId === null ? null : yearRoundMapId(mapId), inOutpost: ready && region.instanceType === 0,
          characterKey: ready && isTravelCharacterKey(region.characterKey) ? region.characterKey : null,
          observation: observed, missionMarkers: window.gwToolsSettings().eliteMissionMapMarkers,
          outposts: ready ? outposts : null, canTravel: links.travel !== null };
        // Native pan and zoom move the drawn markers every frame. Vue changes only
        // when a map opens, closes, moves its box, or its planner input changes.
        const signature = JSON.stringify([next.world?.box, next.world?.continent, next.mission?.box, Boolean(next.mission?.transform),
          next.mapId, next.inOutpost, next.characterKey, lastParty, next.missionMarkers, next.canTravel]);
        if (signature !== lastView || next.outposts !== lastOutposts) { lastView = signature; lastOutposts = next.outposts; app.update(next); }
        const pixelRatio = canvas.width / Math.max(1, canvasBox.width);
        const placedWorld = graphics.update("world", next.world && worldFrame ? { area: worldFrame.generation, continent: worldFrame.continent,
          surface: next.world, markers: scene.world, pixelRatio, zoom: worldFrame.zoom } : null);
        const missionSurface = next.mission?.transform ? { box: next.mission.box, transform: next.mission.transform } : null;
        const placedMission = graphics.update("mission", missionSurface && missionFrame ? { area: missionFrame.generation, continent: 0,
          // The Mission Map zooms from 1 to 3.5; markers grow over that same range.
          surface: missionSurface, markers: scene.mission, pixelRatio, zoom: (missionFrame.zoom - 1) / 2.5 } : null);
        const target = (name: "world" | "mission", box: EliteMapPointerSurface["box"], placed: readonly PlacedEliteMarker[], frameId: number) =>
          placed.length ? [{ name, box, placed, ownsPointer: () => owns(frameId) }] : [];
        targets = [
          ...(missionSurface && missionFrame ? target("mission", missionSurface.box, placedMission, missionFrame.frameId) : []),
          ...(next.world && worldFrame ? target("world", next.world.box, placedWorld, worldFrame.frameId) : []),
        ];
        pointer.refresh();
        frame = requestAnimationFrame(render);
      };
      render();
      if (requestedSkill !== null) { app.find(requestedSkill); requestedSkill = null; }
    } catch (error) {
      app?.dispose(); app = null; remove?.(); cleanup = null;
      console.error("[maps] Elite Skills could not start", error);
      // Nothing on screen shows this failure: the World Map only misses its button.
      window.gwDiagnostics?.event("maps.plannerStartFailed", error);
    } finally { pending = false; }
  }
  /** Maps' link `findElite`: opens the planner on the skill, mounting it first when needed. */
  const find = (skillId: number): "opened" | "unavailable" => {
    if (!enabled || !Number.isSafeInteger(skillId)) return "unavailable";
    if (app) app.find(skillId);
    else { requestedSkill = skillId; void mount(); }
    return "opened";
  };
  function stop() { cancelAnimationFrame(frame); app?.dispose(); app = null; cleanup?.(); cleanup = null; }
  return { find, update(next: boolean) { enabled = next && !disposed; if (enabled) void mount(); else stop(); },
    dispose() { disposed = true; enabled = false; stop(); },
  };
}
