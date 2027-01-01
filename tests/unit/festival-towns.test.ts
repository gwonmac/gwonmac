import assert from "node:assert/strict";
import { test } from "node:test";
import { yearRoundMapId } from "../../app/shared/festival-towns.js";
import { guildWarsMapName } from "../../app/shared/guild-wars-map-names.js";
import { travelGameState } from "../../app/shared/travel-command.js";
import { routeExits } from "../../app/features/cartography/renderer/route-areas.js";

test("every festival town stands for the town whose name it carries, and no other map changes", () => {
  const festival = / (?:outpost )?(?:Halloween|Wintersday|Canthan New Year|Dragon Festival)$/u;
  let towns = 0;
  for (let mapId = 1; mapId < 880; mapId += 1) {
    const name = guildWarsMapName(mapId);
    if (!festival.test(name)) { assert.equal(yearRoundMapId(mapId), mapId, name); continue; }
    towns += 1;
    assert.equal(guildWarsMapName(yearRoundMapId(mapId)), name.replace(festival, ""), name);
  }
  assert.equal(towns, 14);
});

test("the walking route leaves a festival town through the town's own exits", () => {
  assert.ok((routeExits(55, 58)?.length ?? 0) > 0);
  assert.deepEqual(routeExits(809, 58), routeExits(55, 58));
});

// Wrong behavior: a trip to Lion's Arch during Wintersday ends with "did not confirm arrival".
test("Travel reads a festival town as the destination the player chose", () => {
  const state = travelGameState({ status: "ready", mapId: 809, travelContext: "world" });
  assert.equal(state.status === "ready" && state.mapId, 55);
});
