/**
 * Where the planner sends a player (app/shared/elite-planner.ts). What would go wrong without these
 * tests: it suggests a boss that cannot be captured or appears only in one quest while an easy one
 * exists, it sends the player away from a boss in their own area, or a list jumps between continents.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEliteRoutes, eliteStops } from "../../app/shared/elite-planner.js";
import { ELITE_LOCATIONS } from "../../app/shared/elite-locations.js";
import { eliteContinent } from "../../app/shared/elite-skills.js";
import type { UnlockedOutpost } from "../../app/shared/game-progress.js";

const lissah = ELITE_LOCATIONS.find((entry) => entry.boss === "Lissah the Packleader")!;
const skills = [...new Set(ELITE_LOCATIONS.map((entry) => entry.skillId))];
const outpost = (mapId: number, continent: number, x: number, y: number): UnlockedOutpost => ({ mapId, name: `Outpost ${mapId}`, continent, x, y });
const none = createEliteRoutes({ mapId: null, outposts: null });

describe("the way to an elite skill", () => {
  it("never suggests an impossible boss while another one has the skill", () => {
    for (const id of skills) {
      const all = none.bosses(id);
      const impossible = (route: (typeof all)[number]) => /impossible to capture/iu.test(route.location.note ?? "");
      if (all.some((route) => !impossible(route))) assert.equal(impossible(none.best(id)!), false, `skill ${id}`);
    }
  });
  it("follows the reviewed captures, and starts where this character can", () => {
    const reviewed = skills.filter((id) => none.bosses(id).some((route) => route.location.capture));
    assert.equal(reviewed.length, 300);
    for (const id of reviewed) assert.ok(none.best(id)!.location.capture, `skill ${id} ignores its reviewed captures`);
    const [x, y] = lissah.points[0]!;
    const start = outpost(650, 0, x + 300, y); const nearer = outpost(1, 0, x + 1, y);
    const open = createEliteRoutes({ mapId: null, outposts: [start, nearer] }).of(lissah);
    assert.deepEqual([open.outpost, open.start, open.minutes, open.easierFrom], [start, "Longeye's Ledge", 2, ""]);
    // The reviewed outpost is still locked: the nearest open one, without a time nobody measured.
    const locked = createEliteRoutes({ mapId: null, outposts: [nearer] }).of(lissah);
    assert.deepEqual([locked.outpost, locked.start, locked.minutes, locked.easierFrom], [nearer, "", null, "Longeye's Ledge"]);
  });
  it("prefers the boss in this area, and always the player's own choice", () => {
    const here = createEliteRoutes({ mapId: lissah.mapId, outposts: null });
    assert.equal(here.best(lissah.skillId)!.location.id, lissah.id);
    assert.equal(here.best(lissah.skillId)!.here, true);
    const other = here.bosses(lissah.skillId).at(-1)!.location.id;
    assert.equal(here.best(lissah.skillId, [other])!.location.id, other);
  });
  // Wrong behavior: in the Elona Reach outpost the planner says "You are here" before the mission starts.
  it("does not call a mission's outpost the place of its bosses", () => {
    const mission = ELITE_LOCATIONS.find((entry) => entry.mapId === 118)!;
    const inMission = createEliteRoutes({ mapId: 118, outposts: null }).of(mission);
    const before = createEliteRoutes({ mapId: 118, inOutpost: true, outposts: null }).of(mission);
    assert.deepEqual([inMission.here, before.here, before.caveat], [true, false, "During a mission"]);
  });
  it("marks each spot of a boss once, and keeps mission captures in the mission", () => {
    for (const { id, points, capture, note } of ELITE_LOCATIONS) {
      assert.equal(new Set(points.map(String)).size, points.length, id);
      assert.ok(!(capture?.kind === "mission" && /^not during "[^"]+" mission/iu.test(note ?? "")), id);
    }
  });
  it("measures a walk only from an outpost on the same continent", () => {
    const routes = createEliteRoutes({ mapId: null, outposts: [outpost(1, 2, lissah.points[0]![0], lissah.points[0]![1])] });
    assert.equal(routes.of(lissah).outpost, null);
  });
  it("orders a list by area: here first, and one continent before the next", () => {
    const routes = createEliteRoutes({ mapId: lissah.mapId, outposts: null });
    const stops = eliteStops(skills.map((id) => routes.best(id)!), 0);
    assert.equal(stops[0]!.mapId, lissah.mapId);
    assert.equal(new Set(stops.map((stop) => stop.mapId)).size, stops.length);
    assert.equal(stops.reduce((sum, stop) => sum + stop.routes.length, 0), skills.length);
    const order = stops.map((stop) => eliteContinent(stop.routes[0]!.location.region)).filter((value, index, list) => value !== list[index - 1]);
    assert.deepEqual(order, [0, 2, 4]);
  });
});
