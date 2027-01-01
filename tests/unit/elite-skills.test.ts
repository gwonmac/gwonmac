import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ELITE_LOCATIONS } from "../../app/shared/elite-locations.js";
import { travelDestination } from "../../app/shared/travel-destinations.js";
import { EliteTrackingStore } from "../../app/features/cartography/main/elite-tracking.js";
import {
  DEFAULT_ELITE_VIEW, EMPTY_ELITE_TRACKING, changeEliteTracking, eliteContinent, eliteLearned, parseEliteTracking, parseEliteUpdate,
} from "../../app/shared/elite-skills.js";
import { travelCharacterKey } from "../../app/shared/travel-history.js";

const characterA = travelCharacterKey("0123456789abcdef");
const characterB = travelCharacterKey("fedcba9876543210");
const lissah = ELITE_LOCATIONS.find((entry) => entry.boss === "Lissah the Packleader")!;
const fenrir = ELITE_LOCATIONS.find((entry) => entry.boss === "Fenrir")!;

describe("elite capture plans", () => {
  it("imports every distinct location with stable IDs, alternate spawns and missing positions", () => {
    assert.equal(ELITE_LOCATIONS.length, 928);
    assert.equal(new Set(ELITE_LOCATIONS.map((entry) => entry.id)).size, 928);
    assert.equal(new Set(ELITE_LOCATIONS.map((entry) => entry.skillId)).size, 302);
    assert.equal(eliteContinent("Tyria"), 0);
    assert.equal(eliteContinent("Eye of the North"), 0);
    assert.equal(eliteContinent("Cantha"), 2);
    assert.equal(eliteContinent("Elona"), 4);
    assert.equal(ELITE_LOCATIONS.find((entry) => entry.boss === "Flame Djinn")?.region, "Eye of the North");
    assert.equal(lissah.skillId, 338);
    assert.equal(lissah.region, "Eye of the North");
    assert.equal(lissah.id, "039df66148275f66", "saved lists hold these ids");
    assert.deepEqual(lissah.points, [[6463, 1603]]);
    assert.deepEqual(lissah.capture, { from: 650, kind: "walk", ranges: 6.5 });
    // Command Post (436) is a safe area that map travel does not reach; every other walk starts where a player can go.
    assert.deepEqual([...new Set(ELITE_LOCATIONS.flatMap((entry) => entry.capture?.from ?? []))].filter((from) => !travelDestination(from)), [436]);
    for (const { loop, points } of ELITE_LOCATIONS) if (loop) assert.ok(points.length === 1 && loop.some((at) => at.join() === points[0]!.join()));
    assert.ok(ELITE_LOCATIONS.some((entry) => entry.points.length > 1 && entry.note));
    assert.ok(ELITE_LOCATIONS.some((entry) => entry.boss === "Reaper of Agony" && entry.points.length === 0));
    assert.ok(ELITE_LOCATIONS.some((entry) => entry.note?.includes("impossible to capture")));
  });
  it("never interprets unobserved skills as missing or learned", () => {
    assert.equal(eliteLearned(338, null), "unknown");
    assert.equal(eliteLearned(338, { knownThrough: 338, unlocked: new Set() }), "unknown");
    assert.equal(eliteLearned(338, { knownThrough: 339, unlocked: new Set() }), "not-learned");
    assert.equal(eliteLearned(338, { knownThrough: 339, unlocked: new Set([338]) }), "learned");
  });
  it("keeps one chosen boss for a listed skill and rejects invalid input", () => {
    const other = ELITE_LOCATIONS.find((entry) => entry.skillId === lissah.skillId && entry !== lissah)!;
    const first = changeEliteTracking(EMPTY_ELITE_TRACKING, { kind: "boss", locationId: lissah.id }, ELITE_LOCATIONS);
    assert.deepEqual([first.skills, first.bosses], [[338], [lissah.id]]);
    const second = changeEliteTracking(first, { kind: "boss", locationId: other.id }, ELITE_LOCATIONS);
    assert.deepEqual([second.skills, second.bosses], [[338], [other.id]]);
    const removed = changeEliteTracking(second, { kind: "remove", skillId: 338 }, ELITE_LOCATIONS);
    assert.deepEqual([removed.skills, removed.bosses], [[], []]);
    assert.throws(() => parseEliteTracking({ ...first, skills: [] }, ELITE_LOCATIONS));
    assert.throws(() => parseEliteTracking({ ...first, bosses: [lissah.id, other.id] }, ELITE_LOCATIONS));
    assert.throws(() => parseEliteUpdate({ characterKey: characterA, change: { kind: "boss", locationId: "../bad" } }));
    assert.throws(() => parseEliteUpdate({ characterKey: characterA, change: { kind: "track", skillId: 338, extra: true } }));
  });
  it("merges concurrent actions, isolates characters and profiles, and survives restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gwonmac-elites-"));
    try {
      const path = join(dir, "profile-a.json");
      const store = new EliteTrackingStore();
      await Promise.all([lissah, fenrir].map((location) => store.update(path, {
        characterKey: characterA, change: { kind: "track", skillId: location.skillId },
      })));
      const restart = new EliteTrackingStore();
      assert.deepEqual((await restart.get(path, characterA)).skills, [lissah.skillId, fenrir.skillId]);
      assert.deepEqual(await restart.get(path, characterB), EMPTY_ELITE_TRACKING);
      assert.deepEqual(await restart.get(join(dir, "profile-b.json"), characterA), EMPTY_ELITE_TRACKING);
      await writeFile(path, "broken");
      assert.deepEqual(await restart.get(path, characterA), EMPTY_ELITE_TRACKING);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});


describe("elite view persistence", () => {
  const parse = (view: unknown) => parseEliteUpdate({ characterKey: characterA, change: { kind: "view", view } });
  it("rejects malformed or unknown choices", () => {
    const valid = { ...DEFAULT_ELITE_VIEW, professions: { kind: "custom", values: ["W", "R"] } };
    assert.doesNotThrow(() => parse(valid));
    assert.doesNotThrow(() => parse({ ...valid, professions: { kind: "custom", values: [] } }));
    for (const patch of [
      { panelOpen: null }, { learned: "yes" }, { learned: true }, { mode: "all" }, { extra: true },
      { professions: { kind: "custom", values: ["W", "W"] } },
      { professions: { kind: "custom", values: ["Warrior"] } }, { professions: { kind: "mine", values: ["W"] } },
    ]) assert.throws(() => parse({ ...valid, ...patch }));
  });
  it("loads the lists and choices of released apps and saves them in the new form", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gwonmac-elite-view-"));
    const path = join(dir, "tracking.json");
    const released = { search: "Hundred Blades", professions: { kind: "custom", values: ["W"] }, region: "Cantha", learned: "any", mode: "tracked",
      worldMap: false, panelOpen: true, panelHeightRatio: 0.65, focusedSkill: 338 };
    const older: Record<string, unknown> = { ...released }; delete older.learned;
    try {
      await writeFile(path, JSON.stringify({ formatVersion: 1, characters: {
        [characterA]: { skills: [338], activeLocation: lissah.id, missionMap: false },
        [characterB]: { skills: [338, fenrir.skillId], activeLocation: null, view: released },
      } }));
      const store = new EliteTrackingStore();
      assert.deepEqual(await store.get(path, characterA), { skills: [338], bosses: [lissah.id], view: DEFAULT_ELITE_VIEW });
      const view = { professions: { kind: "custom", values: ["W"] }, learned: "any", mode: "tracked", panelOpen: true };
      assert.deepEqual(await store.get(path, characterB), { skills: [338, fenrir.skillId], bosses: [], view });
      await store.update(path, { characterKey: characterA, change: { kind: "track", skillId: fenrir.skillId } });
      const restart = new EliteTrackingStore();
      assert.deepEqual((await restart.get(path, characterA)).skills, [338, fenrir.skillId]);
      assert.deepEqual((await restart.get(path, characterB)).view, view);
      assert.doesNotMatch(await readFile(path, "utf8"), /missionMap|activeLocation|focusedSkill/);
      // The oldest files name the learned choice hideLearned.
      const old = (hideLearned: boolean) => parseEliteTracking({ skills: [], activeLocation: null, view: { ...older, hideLearned } }, ELITE_LOCATIONS).view.learned;
      assert.deepEqual([old(true), old(false)], ["missing", "any"]);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
