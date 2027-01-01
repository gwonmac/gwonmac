/**
 * Crash-loop protection across an ArenaNet client update: the marker files and
 * the directory swap that let a launch tell "this generation has never survived
 * a run" from "this generation works".
 *
 * A candidate is marked before it is served and confirmed only after the client
 * has actually run. An ordinary restart leaves that marker in place so an
 * update that was downloaded but never tried remains the active candidate.
 * Renderer-crash recovery rolls the candidate back for the rest of this app
 * session. It rolls back only to a previous generation that still verifies;
 * without one the candidate stays, because it is the only generation left to play.
 *
 * Nothing about a rollback is kept on disk. One crash does not prove a client
 * broken, and ArenaNet soon refuses the previous one ("Your client may be out of
 * date"), so every app start tries the current client again.
 */
import { readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { isDigest } from "../shared/digest.js";
import { writeAtomicJson } from "../main/core/atomic-file.js";
import {
  COMMON_ARTIFACTS,
  JSPI_ARTIFACTS,
  SNAPSHOT,
} from "../main/core/access-key.js";
import { fingerprintClientGeneration } from "../main/core/client-fingerprint.js";
import type { Manifest } from "../main/core/manifest.js";
import { clientManifestPath } from "../main/core/paths.js";
import {
  readPublishedClientManifest,
  verifyPublishedClientArtifacts,
} from "./published-client.js";

const CANDIDATE_MARKER = ".candidate.json";

export function clientGenerationPaths(artifacts: string): {
  stage: string;
  previous: string;
  failed: string;
  marker: string;
} {
  return {
    stage: `${artifacts}.next`,
    previous: `${artifacts}.previous`,
    failed: `${artifacts}.failed`,
    marker: path.join(artifacts, CANDIDATE_MARKER),
  };
}

interface CandidateMarker {
  formatVersion: 1;
  fingerprint: string;
}

async function exists(target: string): Promise<boolean> {
  return stat(target).then(
    () => true,
    () => false,
  );
}

/** Whether a generation directory holds artifacts that match its own manifest today. */
async function generationVerifies(generation: string): Promise<boolean> {
  try {
    return (
      (await verifyPublishedClientArtifacts(
        generation,
        await readPublishedClientManifest(clientManifestPath(generation)),
      )) === true
    );
  } catch {
    return false;
  }
}

function parseFingerprint(value: unknown): string | null {
  return isDigest(value) ? value : null;
}

function parseCandidateMarker(value: unknown): CandidateMarker | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const fingerprint = parseFingerprint(record.fingerprint);
  return record.formatVersion === 1 && fingerprint
    ? { formatVersion: 1, fingerprint }
    : null;
}

export type ClientCandidate =
  | { status: "none" }
  | { status: "pending"; fingerprint: string }
  | { status: "invalid" };

export async function readClientCandidate(
  artifacts: string,
): Promise<ClientCandidate> {
  const markerPath = clientGenerationPaths(artifacts).marker;
  let raw: string;
  try {
    raw = await readFile(markerPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { status: "none" };
    }
    return { status: "invalid" };
  }
  try {
    const marker = parseCandidateMarker(JSON.parse(raw));
    return marker
      ? { status: "pending", fingerprint: marker.fingerprint }
      : { status: "invalid" };
  } catch {
    return { status: "invalid" };
  }
}

/**
 * The one rule for whether a served generation is an unconfirmed candidate: a
 * pending marker that names exactly its fingerprint. Every activation asks
 * this, whether the generation was published by this launch or by an earlier
 * one, so a candidate that outlived an ordinary restart can still be confirmed.
 */
export async function pendingCandidateFingerprint(
  artifacts: string,
  clientFingerprint: string,
): Promise<string | null> {
  const candidate = await readClientCandidate(artifacts);
  return candidate.status === "pending" &&
    candidate.fingerprint === clientFingerprint
    ? clientFingerprint
    : null;
}

export function clientFingerprint(manifest: Manifest): string {
  const files = [...JSPI_ARTIFACTS, ...COMMON_ARTIFACTS, SNAPSHOT]
    .map((name) => {
      const entry = manifest.entry(name);
      if (!entry) throw new Error(`manifest is missing ${name}`);
      return {
        name,
        size: entry.size,
        chunkHashes: entry.chunkHashes,
      };
    });
  return fingerprintClientGeneration({
    compression: manifest.compression,
    chunkSize: manifest.chunkSize,
    files,
  });
}

export async function markClientCandidate(
  artifacts: string,
  fingerprint: string,
): Promise<void> {
  const marker: CandidateMarker = {
    formatVersion: 1,
    fingerprint,
  };
  await writeAtomicJson(clientGenerationPaths(artifacts).marker, marker);
}

/** Roll back a candidate that caused a proven renderer failure. */
export async function rollbackClientCandidate(
  artifacts: string,
): Promise<{ fingerprint: string | null } | null> {
  const paths = clientGenerationPaths(artifacts);
  const markerPath = paths.marker;
  let marker: unknown;
  try {
    marker = JSON.parse(await readFile(markerPath, "utf8"));
  } catch {
    try {
      await stat(markerPath);
      marker = null;
    } catch {
      return null;
    }
  }
  const fingerprint = parseCandidateMarker(marker)?.fingerprint ?? null;
  // Verify the rollback target before anything moves: a decayed previous
  // generation must not replace the candidate, which at least still runs.
  if (
    !(await exists(artifacts)) ||
    !(await generationVerifies(paths.previous))
  ) {
    return null;
  }

  const failed = paths.failed;
  await rm(failed, { recursive: true, force: true });
  await rename(artifacts, failed);
  try {
    await rename(paths.previous, artifacts);
  } catch (error) {
    await rename(failed, artifacts);
    throw error;
  }
  await rm(failed, { recursive: true, force: true });
  return { fingerprint };
}

/** Prefer the verified previous generation when the candidate marker is torn. */
export async function restoreInvalidClientCandidate(
  artifacts: string,
): Promise<{ fingerprint: string | null } | null> {
  if ((await readClientCandidate(artifacts)).status !== "invalid") {
    return null;
  }
  return rollbackClientCandidate(artifacts);
}

export async function confirmClientCandidate(options: {
  artifacts: string;
  expectedFingerprint: string;
}): Promise<string | null> {
  const markerPath = clientGenerationPaths(options.artifacts).marker;
  let fingerprint: string | null;
  try {
    fingerprint =
      parseCandidateMarker(JSON.parse(await readFile(markerPath, "utf8")))
        ?.fingerprint ?? null;
  } catch {
    return null;
  }
  if (!fingerprint || fingerprint !== options.expectedFingerprint) return null;
  await rm(markerPath, { force: true });
  await rm(clientGenerationPaths(options.artifacts).previous, {
    recursive: true,
    force: true,
  });
  return fingerprint;
}
