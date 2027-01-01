import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CartographyRoute } from "../../app/features/cartography/renderer/reachability-kernel.js";
import {
  ROUTE_RETRY_MS,
  ROUTE_STRAY_UNITS,
  createRouteTracker,
  pullRoute,
  routeFrom,
  routePath,
  routeProgress,
  type RouteTarget,
} from "../../app/features/cartography/renderer/route-path.js";

import { routeAreaAt, routeExits } from "../../app/features/cartography/renderer/route-areas.js";
import type { WalkableTerrainRaster } from "../../app/features/cartography/renderer/cartography-model.js";
import {
  arrived, atQuest, drawRoute, ownLead, questLead, routeWords, type RouteArea, type RouteLead,
} from "../../app/features/cartography/renderer/route-lead.js";
import {
  readCartographyQuestMarker,
  updateCartographyQuest,
} from "../../app/features/cartography/renderer/cartography-player-state.js";

type Step = Readonly<{ centre: readonly [number, number]; edge?: readonly [number, number, number, number] }>;

function route(start: readonly [number, number], end: readonly [number, number], steps: readonly Step[]): CartographyRoute {
  return Object.freeze({
    mapId: 200,
    areaEpoch: 7,
    reached: true,
    start: { x: start[0], y: start[1] },
    end: { x: end[0], y: end[1] },
    centres: Float32Array.from(steps.flatMap(({ centre }) => centre)),
    edges: Float32Array.from(steps.flatMap(({ edge = [0, 0, 0, 0] }) => edge)),
  });
}

// East along y 0..10, then north along x 10..20.
const L_CORRIDOR = route([2, 2], [12, 28], [
  { centre: [5, 5] },
  { centre: [15, 5], edge: [10, 0, 10, 10] },
  { centre: [15, 15], edge: [10, 10, 20, 10] },
  { centre: [15, 25], edge: [20, 20, 10, 20] },
]);

describe("the walking line", () => {
  it("goes straight when nothing is in the way and bends only at the corner a wall forces", () => {
    const straight = route([1, 5], [29, 5], [
      { centre: [5, 5] },
      { centre: [15, 5], edge: [10, 0, 10, 10] },
      { centre: [25, 5], edge: [20, 10, 20, 0] },
    ]);
    assert.deepEqual([...pullRoute(straight)], [1, 5, 29, 5]);
    // A line straight to (12, 28) would leave the corridor before x = 10.
    assert.deepEqual([...pullRoute(L_CORRIDOR)], [2, 2, 10, 10, 12, 28]);
  });

  it("measures progress along the line and never moves the player back to an earlier stretch", () => {
    const path = routePath(Float32Array.of(0, 0, 100, 0, 100, 100), true, 1);
    assert.deepEqual(routeProgress(path, { x: 50, y: 10 }), { along: 50, away: 10 });
    assert.deepEqual([...routeFrom(path, 50)], [50, 0, 100, 0, 100, 100]);
    assert.deepEqual([...routeFrom(path, 150)], [100, 50, 100, 100]);
    // Back near the first stretch, after having walked 150: the line keeps its place.
    assert.equal(routeProgress(path, { x: 50, y: 0 }, 150).along, 150);
  });
});

describe("the route tracker", () => {
  const target: RouteTarget = Object.freeze({ mapId: 200, areaEpoch: 7, x: 12, y: 28, near: 250 });
  const frame = (now: number, player = { x: 2, y: 2 }, asked: RouteTarget | null = target) => ({ now, target: asked, player });

  it("searches once, then again only when the player strays, and a refresh with the same line repaints nothing", () => {
    const searches: RouteTarget[] = [];
    const tracker = createRouteTracker((asked) => { searches.push(asked); return L_CORRIDOR; });
    const first = tracker.update(frame(0));
    assert.equal(first?.path.version, 1);
    for (let now = 16; now < 5_000; now += 16) tracker.update(frame(now, { x: 6, y: 6 }));
    assert.equal(searches.length, 1, "walking along the line costs no search");
    const strayed = tracker.update(frame(5_000, { x: 2 + ROUTE_STRAY_UNITS + 10, y: 2 }));
    assert.equal(searches.length, 2);
    assert.equal(strayed?.path.version, 1, "the kernel found the same line, so the version stays");
  });

  it("counts a line that ends near enough as there, and one that ends short as no way", () => {
    const short = { ...L_CORRIDOR, reached: false };
    const reach = (asked: RouteTarget) => createRouteTracker(() => short).update(frame(0, undefined, asked))?.path;
    // The corridor ends at (12, 28); a marker 100 units on stands in the doorway behind it.
    const doorway = reach({ ...target, y: 128, near: 250 });
    assert.equal(doorway?.reached, true);
    assert.deepEqual([...doorway!.points.slice(-2)], [12, 128]);
    assert.equal(reach({ ...target, y: 428, near: 250 })?.reached, false);
  });

  it("waits after a failed search, searches at once for the next area and drops the line without a target", () => {
    let answer: CartographyRoute | null = null;
    const searches: RouteTarget[] = [];
    const tracker = createRouteTracker((asked) => { searches.push(asked); return answer; });
    assert.equal(tracker.update(frame(0)), null);
    assert.equal(tracker.update(frame(ROUTE_RETRY_MS - 1)), null);
    assert.equal(searches.length, 1, "a failed search is not repeated at once");
    answer = L_CORRIDOR;
    assert.notEqual(tracker.update(frame(ROUTE_RETRY_MS)), null);
    // The same goal in the next area: the kernel still answers for map 200, so the line is refused.
    const next = { ...target, mapId: 201, areaEpoch: 8 };
    assert.equal(tracker.update(frame(ROUTE_RETRY_MS + 16, undefined, next)), null);
    assert.deepEqual(searches.at(-1), next, "a new area searches without waiting");
    assert.equal(tracker.update(frame(ROUTE_RETRY_MS + 32, undefined, null)), null);
    assert.equal(searches.length, 3);
  });
});

describe("what the route knows about other areas", () => {
  it("names the area a point clearly means and nothing where two areas share the ground", () => {
    assert.equal(routeAreaAt(0, 7_050, 4_572), 33, "Old Ascalon");
    assert.equal(routeAreaAt(0, 7_610, 4_850), 104, "Pockmark Flats");
    assert.equal(routeAreaAt(0, 3_312, 4_256), null, "Cursed Lands and Nebo Terrace have one outline");
    assert.equal(routeAreaAt(0, -500, 4_572), null, "left of the map");
    assert.equal(routeAreaAt(3, 100, 100), null, "a continent without a table");
  });

  it("finds the exits through the fewest areas, and has no way off the continent's ground", () => {
    assert.deepEqual(routeExits(33, 104)?.map(({ to }) => to), [101, 104]);
    // Lornar's Pass opens into Dreadnought's Drift itself; another list has this exit at Beacon's Perch.
    assert.deepEqual(routeExits(90, 97), [{ to: 97, x: 4_681, y: 5_034 }]);
    assert.equal(routeExits(33, 146), null, "pre-Searing Ascalon");
  });
});

/** Ground 20 map units wide and 10 high at (left, top), walkable except its right quarter. */
function area(mapId: number, left: number, top: number, mission = false): RouteArea {
  const width = 20, height = 10;
  const words = new Uint32Array(Math.ceil(width * height / 32));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < 15; x += 1) {
    const index = y * width + x;
    words[index >>> 5]! |= 1 << (index & 31);
  }
  const ground = { mapLeft: left, mapTop: top, mapUnitsPerPixel: 1, width, height, words } as unknown as WalkableTerrainRaster;
  return { continent: 0, mapId, areaEpoch: 7, worldAnchor: { x: left, y: top }, ground, mission };
}
const point = (x: number, y: number, slack = 8) => ({ continent: 0, x, y, slack });
const view = (points: readonly number[], reached = true, along = 0) => ({ path: routePath(Float32Array.from(points), reached, 1), along });

describe("where the route leads", () => {
  const here = area(33, 7_040, 4_565);

  it("searches for a point in this area in its own game units", () => {
    const lead = ownLead(point(7_050, 4_570), here);
    assert.equal(lead?.state, "here");
    assert.deepEqual(lead?.target, { mapId: 33, areaEpoch: 7, x: 960, y: -480, near: 250 });
    assert.equal(lead?.otherwise, null);
    assert.equal(ownLead({ ...point(7_050, 4_570), continent: 2 }, here), null, "another continent forgets it");
  });

  it("moves a click just beside the ground onto it, ring included, and no further than asked", () => {
    assert.deepEqual(ownLead(point(7_058, 4_570.5), here)?.end, { x: 7_054.5, y: 4_570.5 });
    assert.deepEqual(ownLead(point(7_058, 4_570.5, 2), here)?.end, point(7_058, 4_570.5, 2));
  });

  it("leads to the next exit for a point in another area, never to the nearest ground", () => {
    const lead = ownLead(point(7_610, 4_850), here);
    assert.equal(lead?.state, "exit");
    assert.deepEqual(lead?.exits.map(({ to }) => to), [101, 104]);
    const [exit] = routeExits(33, 104)!;
    assert.deepEqual([lead?.target?.x, lead?.target?.y], [(exit!.x - 7_040) * 96, (4_565 - exit!.y) * 96]);
  });

  it("gives only a direction where no way or no single area is known", () => {
    const unclear = ownLead(point(20, 20), here)!;
    assert.deepEqual([unclear.state, unclear.target], ["unclear", null]);
    // An area the table has no exits for cannot lead anywhere.
    const unknown = ownLead(point(7_610, 4_850), area(9_999, 7_040, 4_565))!;
    assert.deepEqual([unknown.state, unknown.target], ["unknown", null]);
    const drawn = drawRoute({ lead: unknown, view: null, along: 0, player: { x: 0, y: 0 }, area: here, onward: false, version: "1" });
    assert.deepEqual([...drawn.solid], []);
    assert.deepEqual([...drawn.dotted], [7_040, 4_565, 7_610, 4_850]);
  });

  it("keeps the exit ready for an outpost that holds ground nobody can reach from inside", () => {
    // The outpost's own map file covers the area outside its gate.
    const lead = ownLead(point(7_610, 4_850), area(33, 7_600, 4_845));
    assert.equal(lead?.state, "here");
    assert.equal(lead?.otherwise?.state, "exit");
  });

  // Wrong behavior: in The Great Northern Wall the line leads to the outpost's gate, which the mission does not have.
  it("takes no exit of the outpost while its mission runs", () => {
    const outside = point(7_210, 4_440);
    assert.equal(ownLead(outside, area(28, 7_300, 4_500))?.state, "exit");
    assert.equal(ownLead(outside, area(28, 7_300, 4_500, true))?.state, "unknown");
  });

  it("leads to the quest marker only in the area it was read in, and knows the quest from its exit", () => {
    const quest = { mapId: 33, x: 960, y: -480, here: false };
    const lead = questLead(quest, here);
    assert.deepEqual(lead?.end, { x: 7_050, y: 4_570 });
    assert.equal(questLead({ ...quest, mapId: 101 }, here), null);
    assert.equal(atQuest(quest, quest), false, "the exit toward the quest is not the quest");
    assert.equal(atQuest({ ...quest, here: true }, { x: 960, y: -780 }), true);
    assert.equal(atQuest({ ...quest, here: true }, { x: 960, y: -980 }), false);
  });
});

describe("arriving at the player's point", () => {
  const lead = ownLead(point(7_050, 4_570), area(33, 7_040, 4_565))!;

  it("is being near it along the line, not through a wall or in front of a shut gate", () => {
    const end = lead.target!;
    const near = { x: end.x - 200, y: end.y };
    assert.equal(arrived(lead, view([end.x - 2_000, end.y, end.x, end.y], true, 1_800), near), true);
    assert.equal(arrived(lead, view([end.x - 2_000, end.y, end.x, end.y], true, 1_600), { x: end.x - 400, y: end.y }), false);
    // 200 units away as the crow flies, with 3,000 still to walk.
    assert.equal(arrived(lead, view([near.x, near.y, end.x, end.y + 1_500, end.x, end.y]), near), false);
    assert.equal(arrived(lead, view([near.x, near.y, near.x + 10, near.y], false), near), false);
  });
});

describe("what the player sees and reads", () => {
  const here = area(33, 7_040, 4_565);
  const exit = ownLead(point(7_610, 4_850), here)!;
  const words = (lead: RouteLead | null, rest: Partial<Parameters<typeof routeWords>[0]> = {}) =>
    routeWords({ lead, reached: true, ownPoint: lead?.kind === "own", atQuest: false, following: false, quest: false, nextArea: "Regent Valley", ...rest });

  it("draws the walk solid and the rest of a longer trip dotted, on the World Map only", () => {
    const line = view([0, 0, 960, 0]);
    const draw = (onward: boolean, reached = true) =>
      drawRoute({ lead: exit, view: { ...line, path: { ...line.path, reached } }, along: 0, player: { x: 0, y: 0 }, area: here, onward, version: "1" });
    assert.deepEqual([...draw(false).solid], [7_040, 4_565, 7_050, 4_565]);
    assert.deepEqual([...draw(false).dotted], []);
    const [first, second] = exit.exits;
    assert.deepEqual([...draw(true).dotted], [first!.x, first!.y, second!.x, second!.y, 7_610, 4_850]);
    assert.equal(draw(true).stops.length, 2);
    // A shut gate before the exit: the line stops there and the rest is a direction.
    assert.deepEqual([...draw(false, false).dotted], [7_050, 4_565, first!.x, first!.y]);
  });

  it("says where the route leads, or why it does not", () => {
    const hint = "Right-click the Mission Map or World Map to set a point.";
    assert.deepEqual(words(null), [hint]);
    assert.deepEqual(words(null, { following: true }), ["No quest marker to follow.", hint]);
    assert.deepEqual(words(null, { ownPoint: true }), ["Waiting for the map."]);
    assert.deepEqual(words(exit, { reached: null }), ["Looking for the way to your point."], "no claim before the search has an answer");
    assert.deepEqual(words(exit), ["Leads to your point.", "Next area: Regent Valley."]);
    assert.deepEqual(words(exit, { following: true, quest: true }).at(-1), "Your quest continues afterwards.");
    assert.equal(words(exit, { reached: false })[0], "No walkable way to your point.");
    const quest = questLead({ mapId: 33, x: 0, y: 0, here: true }, here);
    assert.deepEqual(words(quest, { following: true, quest: true }), ["Leads to your active quest."]);
    assert.deepEqual(words(quest, { atQuest: true }), ["You are at your quest."]);
  });
});

describe("the quest marker Maps receives", () => {
  it("belongs to the map Progress read it on, and goes away at a loading screen", () => {
    const ready = { status: "ready", sequence: 1, mapId: 13, characterKey: "00000000000000aa", missions: null,
      vanquished: null, cartographer: null, areas: [], quest: { id: 31, mapId: 81, marker: { x: -1_250.5, y: 3_400 } } } as const;
    updateCartographyQuest(ready);
    // The marker is where the client points in map 13 (the exit toward map 81), so it carries map 13.
    assert.deepEqual(readCartographyQuestMarker(), { mapId: 13, x: -1_250.5, y: 3_400, here: false });
    updateCartographyQuest({ ...ready, quest: { ...ready.quest, marker: null } });
    assert.equal(readCartographyQuestMarker(), null);
    updateCartographyQuest(ready);
    updateCartographyQuest(null);
    assert.equal(readCartographyQuestMarker(), null);
  });
});
