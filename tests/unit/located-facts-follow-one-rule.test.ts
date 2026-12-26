/**
 * `supportedEnhancementCapabilities` alone says which facts a feature needs.
 * The verifier keeps only facts a feature needs, and the process boundary
 * refuses a build that carries a fact it cannot use. A second list would let
 * one refused shared fact fail the transform and switch every Tool off.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  ENHANCEMENT_BUILDS,
  hasUnsupportedFacts,
  supportedEnhancementCapabilities,
  type KnownEnhancementBuild,
} from "../../app/client/certification/enhancement-builds.js";
import {
  withOnlyNeededFacts,
  type EnhancementFact,
} from "../../app/client/certification/enhancement-feature-acceptance.js";
import { capabilityRecord } from "../../app/shared/enhancement-contracts.js";

const complete = ENHANCEMENT_BUILDS.at(-1)!;
const without = (...facts: EnhancementFact[]): KnownEnhancementBuild => {
  const build = { ...complete };
  for (const fact of facts) delete build[fact];
  return build;
};

for (const [missing, lost, kept] of [
  // Quick Item Move once missed the drain in the verifier's own list.
  ["gameThread", ["quickItemMove", "travelAction", "characterSwitchAction", "whisperChat", "resignAction"],
    ["nativeCursor", "partyObservation", "chatFiltering", "progressObservation"]],
  ["preGameControls", ["quickItemMove", "characterSwitchAction"], ["travelAction", "whisperChat"]],
] as const) {
  test(`without ${missing}, only the features that need it go`, () => {
    const build = without(missing);
    const supported = supportedEnhancementCapabilities(build);
    for (const feature of lost) assert.equal(supported[feature], false, feature);
    for (const feature of kept) assert.equal(supported[feature], true, feature);
    assert.equal(hasUnsupportedFacts(build), true, "the boundary refuses the facts left without it");
    const reduced = withOnlyNeededFacts(build, supported);
    assert.equal(reduced.quickItemMove, undefined);
    assert.equal(hasUnsupportedFacts(reduced), false);
    assert.deepEqual(supportedEnhancementCapabilities(reduced), supported);
  });
}

test("Skill Cooldowns keep the player skillbar without the Party facts", () => {
  const only = withOnlyNeededFacts(complete, capabilityRecord((feature) =>
    feature === "playRegionObservation" || feature === "skillCooldownObservation"));
  assert.deepEqual(only.playerSkillbarObservation, complete.playerSkillbarObservation);
  assert.equal(only.partyObservation, undefined);
  assert.equal(only.uiDispatcher, undefined);
});
