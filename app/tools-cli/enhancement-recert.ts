/**
 * The Enhancement recertification report behind `certification recertify`: a
 * candidate build entry derived from a client this repository does not yet
 * know, plus the evidence behind it.
 *
 * It proposes; a human certifies. The output is a draft table entry plus the
 * structural findings that produced it. Every output hash comes from the
 * runtime verifier, which derives its own build from the bytes and runs the
 * transform on it, so the report names the module a launch would serve and
 * cannot disagree with it. Nothing here edits the shipped tables — an entry
 * becomes certified when a person reads the evidence and commits it.
 *
 * It recovers indices, not semantics. What the hooked functions mean still has
 * to be re-measured; `docs/recertify.md` owns that work.
 *
 * Argument parsing, printing and the exit code belong to `certification.ts`;
 * this module owns no command line.
 */
import { createHash } from "node:crypto";
import {
  enhancementCapabilitiesForProfile,
  type EnhancementCapabilityProfile,
} from "../shared/enhancement-contracts.js";
import {
  inspectEnhancementCandidate,
  type EnhancementCandidateReport,
} from "../client/certification/enhancement-candidate.js";
import { verifyLocalClientBytes } from "../client/certification/local-client-verifier.js";
import {
  ENHANCEMENT_BUILDS,
  enhancementProfilesForBuild,
  enhancementOutputSha256,
  findEnhancementBuild,
  type EnhancementOutputHashes,
} from "../client/certification/enhancement-builds.js";
import {
  inspectEnhancementStructuralEvidence,
  type EnhancementStructuralEvidenceReport,
  type PlayerChatMessageAnchors,
} from "../client/certification/enhancement-structural-evidence.js";
import {
  preparePostTemplateSaveModule,
  type PostTemplateSaveModule,
  type TemplateSaveResolution,
} from "../client/certification/template-save-verifier.js";

interface EnhancementRecertificationFailure {
  readonly officialSha256: string;
  readonly templateSaveApplied: false;
  readonly templateSaveResolution: "underivable" | "transform-failed";
  readonly candidateInspected: false;
  readonly structuralEvidence: null;
  readonly derivedOutputSha256: null;
  readonly bundleVerified: false;
  readonly bundleFailure: string;
}

interface EnhancementRecertificationSuccess
  extends EnhancementCandidateReport {
  readonly officialSha256: string;
  readonly templateSaveApplied: true;
  readonly templateSaveResolution: TemplateSaveResolution;
  readonly candidateInspected: true;
  readonly structuralEvidence: EnhancementStructuralEvidenceReport;
  readonly derivedOutputSha256: EnhancementOutputHashes | null;
  readonly bundleVerified: boolean;
  readonly bundleFailure: string | null;
}

export type EnhancementRecertificationReport =
  | EnhancementRecertificationFailure
  | EnhancementRecertificationSuccess;

function failureMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "template-save transform failed";
}

/** Inspect only the post-template module that the application would serve. */
export function recertifyEnhancementBytes(
  official: Uint8Array,
  messageAnchors: PlayerChatMessageAnchors,
): EnhancementRecertificationReport {
  const officialSha256 = createHash("sha256").update(official).digest("hex");
  let postTemplate: PostTemplateSaveModule | null;
  try {
    postTemplate = preparePostTemplateSaveModule(official);
  } catch (error) {
    return {
      officialSha256,
      templateSaveApplied: false,
      templateSaveResolution: "transform-failed",
      candidateInspected: false,
      structuralEvidence: null,
      derivedOutputSha256: null,
      bundleVerified: false,
      bundleFailure: `template-save transform failed: ${failureMessage(error)}`,
    };
  }
  if (!postTemplate) {
    return {
      officialSha256,
      templateSaveApplied: false,
      templateSaveResolution: "underivable",
      candidateInspected: false,
      structuralEvidence: null,
      derivedOutputSha256: null,
      bundleVerified: false,
      bundleFailure:
        "template-save structure could not be verified; enhancement candidate was not inspected",
    };
  }

  return inspectPostTemplateEnhancementBytes(
    official,
    postTemplate.bytes,
    postTemplate.resolution,
    messageAnchors,
  );
}

/**
 * Build review evidence from the exact post-template bytes, never a grant.
 * For a client with a certified entry it also derives the output hash of
 * every pinned profile; `bundleVerified` says they all equal the pinned ones.
 */
export function inspectPostTemplateEnhancementBytes(
  official: Uint8Array,
  postTemplate: Uint8Array,
  templateSaveResolution: TemplateSaveResolution,
  messageAnchors: PlayerChatMessageAnchors,
): EnhancementRecertificationSuccess {
  const report = inspectEnhancementCandidate(postTemplate);
  const structuralEvidence = inspectEnhancementStructuralEvidence(
    postTemplate,
    messageAnchors,
  );
  const certified = findEnhancementBuild(report.sha256);
  let derivedOutputSha256: EnhancementOutputHashes | null = null;
  let bundleVerified = false;
  let bundleFailure: string | null = null;
  if (certified) {
    try {
      const derived: Partial<Record<EnhancementCapabilityProfile, string>> = {};
      for (const profile of enhancementProfilesForBuild(certified)) {
        const capabilities = enhancementCapabilitiesForProfile(profile);
        if (!capabilities) throw new Error(`unknown capability profile ${profile}`);
        // The verifier's own build, not the certified entry, is the transform
        // input: a launch never transforms with a reviewed table fact.
        const verified = verifyLocalClientBytes(official, capabilities);
        const output = verified.enhancementBuild?.sha256 === certified.sha256
          ? verified.enhancementBuild.outputSha256[profile]
          : undefined;
        if (output === undefined) {
          throw new Error(
            `the runtime verifier does not derive ${profile} (${verified.status})`,
          );
        }
        derived[profile] = output;
      }
      derivedOutputSha256 = Object.freeze(derived);
      for (const profile of enhancementProfilesForBuild(certified)) {
        const expected = enhancementOutputSha256(
          certified,
          enhancementCapabilitiesForProfile(profile)!,
        );
        if (expected === null || derivedOutputSha256[profile] !== expected) {
          throw new Error(
            `derived ${profile} output ${derivedOutputSha256[profile]} is not certified`,
          );
        }
      }
      bundleVerified = true;
    } catch (error) {
      bundleFailure = error instanceof Error ? error.message : "transform failed";
    }
  }
  return {
    officialSha256: createHash("sha256").update(official).digest("hex"),
    templateSaveApplied: true,
    templateSaveResolution,
    candidateInspected: true,
    structuralEvidence,
    derivedOutputSha256,
    ...report,
    bundleVerified,
    bundleFailure,
  };
}

/** The semantic anchors a candidate is measured against: today's baseline. */
export function currentMessageAnchors(): PlayerChatMessageAnchors {
  const baseline = ENHANCEMENT_BUILDS.at(-1);
  if (!baseline) {
    throw new Error("enhancement recertification has no semantic baseline");
  }
  const party = baseline.partyObservation;
  const dispatcher = baseline.uiDispatcher;
  if (!party || !dispatcher) {
    throw new Error("enhancement baseline has no party observation evidence");
  }
  return Object.freeze({
    playerChatMessage: dispatcher.playerChatMessage,
    nearbyPlayerMessages: Object.freeze([
      party.nearbyPlayerMessages[0],
      party.nearbyPlayerMessages[1],
    ] as [number, number]),
  });
}
