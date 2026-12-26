import assert from "node:assert/strict";
import test from "node:test";
import { ENHANCEMENT_BUILDS } from "../../app/client/certification/enhancement-builds.js";
import {
  diagnoseLocalSkillbarFailures,
  type LocalSkillbarProofs,
} from "../../app/client/certification/local-client-skillbar-verifier.js";

const build = ENHANCEMENT_BUILDS[0]!;

function proofs(
  overrides: Partial<LocalSkillbarProofs> = {},
): LocalSkillbarProofs {
  return Object.freeze({
    requestedGeometry: true,
    requestedCooldown: true,
    playerSkillbar: build.playerSkillbarObservation!,
    cooldownObservationLayout: build.observationBase!.layout,
    geometry: build.skillSlotGeometry!,
    cooldown: build.skillCooldownObservation!,
    needsStructuralEvidence: false,
    ...overrides,
  });
}

const noSharedFailures = Object.freeze({
  skillSlotGeometry: null,
  skillCooldownObservation: null,
});

test("skillbar diagnostics preserve feature-local failure precedence", () => {
  const missingObservation = diagnoseLocalSkillbarFailures(proofs({
    cooldownObservationLayout: null,
    playerSkillbar: null,
    cooldown: null,
    needsStructuralEvidence: true,
  }), noSharedFailures);
  assert.deepEqual(missingObservation.skillCooldownObservation, {
    status: "changed",
    invariant: "skill-cooldown.observation-base",
  });

  const ambiguousPlayerBar = diagnoseLocalSkillbarFailures(proofs({
    playerSkillbar: null,
    cooldown: null,
    needsStructuralEvidence: true,
    ambiguousPlayerSkillbarCandidates: 2,
  }), noSharedFailures);
  assert.deepEqual(ambiguousPlayerBar.skillCooldownObservation, {
    status: "ambiguous",
    invariant: "skill-cooldown.player-skillbar",
    candidates: 2,
  });

  const missingReader = diagnoseLocalSkillbarFailures(proofs({
    cooldown: null,
    needsStructuralEvidence: true,
  }), noSharedFailures);
  assert.deepEqual(missingReader.skillCooldownObservation, {
    status: "changed",
    invariant: "skill-cooldown.recharge-reader",
  });
});

test("shared module failures override skillbar-specific diagnostics", () => {
  const failures = diagnoseLocalSkillbarFailures(proofs({
    geometry: null,
    cooldown: null,
    needsStructuralEvidence: true,
  }), {
    skillSlotGeometry: {
      status: "changed",
      invariant: "module.analysis-budget",
    },
    skillCooldownObservation: {
      status: "changed",
      invariant: "module.wasm-validation",
    },
  });
  assert.deepEqual(failures, {
    skillSlotGeometry: {
      status: "changed",
      invariant: "module.analysis-budget",
    },
    skillCooldownObservation: {
      status: "changed",
      invariant: "module.wasm-validation",
    },
  });
});
