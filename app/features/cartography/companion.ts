/**
 * The map engine in the game host: the Elite Skill Planner inside the native
 * maps, and the player state and live play region the Cartography stage reads,
 * while any map Feature is on (./shared/map-features.ts). Both follow the shared
 * snapshot and party feeds. While the walking route follows the active quest,
 * it reads the quest's marker from `game.progress`; the planner reads the
 * outposts there that are nearest each boss. It provides the Elite Skill
 * Planner's link `findElite` for the Build Library.
 */
import {
  clearCartographyPlayerState,
  updateCartographyPlayerState,
  connectCartographyPlayRegion,
  updateCartographyQuest,
} from "./renderer/cartography-player-state.js";
import { createEliteMapInstallation } from "./renderer/elite-map-installation.js";
import { provideLink } from "../../renderer/feature-links.js";
import { unlockedOutposts, type AreaRow, type UnlockedOutpost } from "../../shared/game-progress.js";
import { anyMapFeatureOn } from "./shared/map-features.js";
import type { ToolsCompanionPart } from "../../renderer/tools-companion-part.js";

export default {
  id: "cartography",
  prepare({ exports, substrates: { observation } }) {
    return {
      activate(context) {
        let areas: readonly AreaRow[] | null = null;
        let outposts: readonly UnlockedOutpost[] | null = null;
        let outpostsFrom: readonly unknown[] = [];
        /** Recomputed only when the game's area table or this character's unlocks change. */
        const reachable = (words: readonly number[] | null) => {
          const from = [areas, words?.join()];
          if (from.some((value, index) => value !== outpostsFrom[index])) {
            outpostsFrom = from;
            outposts = areas && words ? unlockedOutposts(areas, words) : null;
          }
          return outposts;
        };
        const eliteMaps = createEliteMapInstallation({ exports,
          state: () => {
            const region = context.snapshot().playRegionState;
            const state = observation.state;
            return { region, observation: observation.party ?? { status: "waiting" },
              outposts: reachable(region.status === "ready" ? region.unlockedMapWords : null),
              onWorldMap: region.status === "ready" && state?.status === "ready"
                && state.mapId === region.mapId && state.onWorldMap };
          },
        });
        const stopLink = provideLink("eliteSkills", { findElite: (skillId) => eliteMaps.find(skillId) });
        let identity = "";
        const wanted = () => anyMapFeatureOn((id) => context.on(id));
        observation.observeStateWhen(wanted);
        observation.observePartyWhen(wanted);
        observation.observeTargetWhen(wanted);
        observation.onState(updateCartographyPlayerState);
        connectCartographyPlayRegion(() => context.playRegion());
        let stopQuest: (() => void) | null = null;
        const stopQuestRoute = () => { stopQuest?.(); stopQuest = null; updateCartographyQuest(null); };
        let stopOutposts: (() => void) | null = null;
        return {
          sync() {
            const region = context.snapshot().playRegionState;
            const next = region.status === "ready" ? `${region.characterKey}:${region.mapId}` : "";
            if (next !== identity) { observation.rereadParty(); identity = next; }
            const { settings } = context.snapshot();
            // Each key is its map Feature's switch, so with the engine on it reads as that Feature on.
            const on = wanted();
            eliteMaps.update(on && settings.eliteSkillsEnabled);
            if (on && settings.eliteSkillsEnabled) {
              stopOutposts ??= context.game.progress.subscribe((progress) => { areas = progress?.areas ?? null; });
            } else { stopOutposts?.(); stopOutposts = null; areas = null; }
            if (on && settings.cartographyRouteEnabled && settings.cartographyFollowQuestEnabled) {
              stopQuest ??= context.game.progress.subscribe(updateCartographyQuest);
            } else stopQuestRoute();
          },
          disposePresentation: [stopLink, stopQuestRoute, () => stopOutposts?.(), clearCartographyPlayerState, () => eliteMaps.dispose()],
        };
      },
    };
  },
} satisfies ToolsCompanionPart;
