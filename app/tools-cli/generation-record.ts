/**
 * Writes what the runtime verifier derives from a client into that client's
 * generation file (`app/client/certification/reviewed-client-<id>.ts`), so no
 * maintainer retypes an Enhancement record or pastes an output hash.
 *
 * - A client some generation already records gets new output hashes only. Its
 *   reviewed facts are never touched.
 * - A client without a record gets a draft: every fact the verifier proves
 *   with today's reviewed facts, its outputs, memory-code digest and new
 *   relocation identities. A same-day rebuild, whose facts all equal an older
 *   record, gets a short file that names that record.
 *
 * A written record is a draft until a person reviews the diff. It can state
 * only what the verifier already proves, so it grants nothing by itself.
 * Reading the client and running the verifier belong to `certification.ts`.
 */
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  enhancementCapabilitiesCover,
  enhancementCapabilitiesForProfile,
  type EnhancementCapabilityProfile,
} from "../shared/enhancement-contracts.js";
import {
  supportedEnhancementCapabilities,
  type EnhancementOutputHashes,
  type KnownEnhancementBuild,
} from "../client/certification/enhancement-build-model.js";
import type { ClientGeneration } from "../client/certification/reviewed-facts.js";
import {
  generationConstant,
  generationFile,
  newGenerationSource,
  registerGeneration,
  REPOSITORY_ROOT,
  REVIEWED_FACTS_FILE,
  type SourceWrite,
} from "./generation-file.js";

export type DerivedRecord = Readonly<{
  /** The verifier's own build with every feature requested. */
  build: KnownEnhancementBuild;
  outputSha256: EnhancementOutputHashes;
  memoryCodeSha256: string;
  /** Relocation identities no older generation lists. */
  identities: Readonly<Record<string, readonly string[]>>;
}>;

/**
 * The profiles a record pins, as far as `build` supports them: its own and
 * those of the newest other client. A draft lacks a profile until the feature
 * that profile needs is reviewed, so its own list alone is not enough.
 */
export function recordProfiles(
  build: KnownEnhancementBuild,
  generations: readonly ClientGeneration[],
): EnhancementCapabilityProfile[] {
  const newest = generations.flatMap((generation) => generation.builds)
    .filter((recorded) => recorded.sha256 !== build.sha256).at(-1);
  const supported = supportedEnhancementCapabilities(build);
  const profiles = new Set([...Object.keys(newest?.outputSha256 ?? {}), ...Object.keys(build.outputSha256)]);
  return [...profiles].filter((profile): profile is EnhancementCapabilityProfile => {
    const capabilities = enhancementCapabilitiesForProfile(profile);
    return capabilities !== null && enhancementCapabilitiesCover(supported, capabilities);
  });
}

/** A hash key stays quoted whatever its first digit is. */
const IDENTIFIER = /^(?![0-9a-f]{64}$)[A-Za-z_$][\w$]*$/u;

/** A plain value as the frozen literal source a generation file may hold. */
export function literalSource(value: unknown, indent = ""): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    return value.every((item) => typeof item !== "object" || item === null)
      ? `Object.freeze([${value.map((item) => JSON.stringify(item)).join(", ")}] as const)`
      : `Object.freeze([\n${value.map((item) => `${inner}${literalSource(item, inner)},\n`).join("")}${indent}] as const)`;
  }
  if (value !== null && typeof value === "object") {
    return `Object.freeze({\n${Object.entries(value).map(([key, item]) =>
      `${inner}${IDENTIFIER.test(key) ? key : JSON.stringify(key)}: ${literalSource(item, inner)},\n`).join("")}${indent}})`;
  }
  if (value === null || typeof value === "string" || typeof value === "boolean"
    || (typeof value === "number" && Number.isFinite(value))) return JSON.stringify(value);
  throw new Error(`record: cannot write ${typeof value} as reviewed data`);
}

const OUTPUTS_OPEN = "outputSha256: Object.freeze({\n";

/** `source` with the output hashes of the record for `sha256` replaced. */
export function withOutputHashes(source: string, sha256: string, outputs: EnhancementOutputHashes): string {
  const record = source.indexOf(`sha256: "${sha256}",\n`);
  const open = record < 0 ? -1 : source.indexOf(OUTPUTS_OPEN, record);
  // The hashes must follow their own record's input hash directly.
  if (open < 0 || source.slice(record, open).split("\n").length !== 2) {
    throw new Error(`record: cannot find the output hashes of ${sha256}`);
  }
  const indent = source.slice(source.lastIndexOf("\n", open) + 1, open);
  const close = source.indexOf(`\n${indent}}),\n`, open);
  if (close < 0) throw new Error(`record: cannot find the end of the output hashes of ${sha256}`);
  return `${source.slice(0, open)}outputSha256: ${literalSource(outputs, indent)}${
    source.slice(close + `\n${indent}})`.length)}`;
}

/** The facts of a build without what every client has of its own. */
function clientIndependent(build: KnownEnhancementBuild): Partial<KnownEnhancementBuild> {
  const { sha256: _sha256, outputSha256: _outputs, buildId: _buildId, ...facts } = build;
  return facts;
}

function relinkSource(id: string, relinkOf: string, record: DerivedRecord): string {
  return `/**
 * Reviewed facts for one ArenaNet client generation. The ${id} client is a
 * rebuild of ${relinkOf}: every reviewed fact carries over, so this file
 * states only what is this client's own.
 */
import type { RelinkedGeneration } from "./reviewed-facts.js";

export const ${generationConstant(id)}: RelinkedGeneration = Object.freeze({
  id: "${id}",
  relinkOf: "${relinkOf}",
  sha256: "${record.build.sha256}",
  outputSha256: ${literalSource(record.outputSha256, "  ")},
  buildId: ${record.build.buildId},
  memoryCodeSha256: "${record.memoryCodeSha256}",
});
`;
}

function withRecord(source: string, record: DerivedRecord): string {
  const empty = /\n(?: {2}\/\/ [^\n]*\n)* {2}builds: Object\.freeze\(\[\]\),\n {2}identities: Object\.freeze\(\{\}\),\n/u;
  if (!empty.test(source)) throw new Error("record: the generation file already holds a record or identities; edit it by hand");
  const { sha256, outputSha256: _none, ...facts } = record.build;
  const build = { sha256, outputSha256: record.outputSha256, ...facts };
  return source
    .replace(empty, () => `\n  builds: Object.freeze([BUILD]),\n  memoryCodeSha256: "${record.memoryCodeSha256}",\n`
      + `  identities: ${literalSource(record.identities, "  ")},\n`)
    .replace("\nexport const ", () => `\nconst BUILD: KnownEnhancementBuild = ${literalSource(build)};\n\nexport const `)
    .replace(/^(import type \{[^\n]*\} from "\.\/reviewed-facts\.js";\n)/mu, (line) =>
      `${line}import type { KnownEnhancementBuild } from "./enhancement-build-model.js";\n`);
}

/**
 * The source files that record `record` for the client `id` names, with
 * absolute paths, read through `read` (null for a missing file).
 */
export function recordWrites(
  id: string,
  record: DerivedRecord,
  generations: readonly ClientGeneration[],
  read: (file: string) => string | null,
): SourceWrite[] {
  const absolute = (file: string) => path.join(REPOSITORY_ROOT, file);
  const known = generations.find((generation) =>
    generation.builds.some((build) => build.sha256 === record.build.sha256));
  if (known) {
    const pinned = known.builds.find((build) => build.sha256 === record.build.sha256)!;
    const lost = Object.keys(pinned.outputSha256).filter((profile) => !Object.hasOwn(record.outputSha256, profile));
    if (lost.length > 0) {
      throw new Error(`record: ${known.id} pins ${lost.join(", ")}, which the verifier no longer derives`);
    }
    const file = absolute(generationFile(known.id));
    const source = read(file);
    if (source === null) throw new Error(`record: ${file} is missing`);
    return [{ file, source: withOutputHashes(source, record.build.sha256, record.outputSha256) }];
  }
  const file = absolute(generationFile(id));
  const existing = read(file);
  const facts = absolute(REVIEWED_FACTS_FILE);
  const register = (): SourceWrite => {
    const source = read(facts);
    if (source === null) throw new Error(`record: ${REVIEWED_FACTS_FILE} is missing`);
    return { file: facts, source: registerGeneration(source, id) };
  };
  if (existing !== null) return [{ file, source: withRecord(existing, record) }];
  const same = generations.find((generation) => generation.memoryCodeSha256 === record.memoryCodeSha256
    && generation.builds.length === 1
    && isDeepStrictEqual(clientIndependent(generation.builds[0]!), clientIndependent(record.build)));
  // Its identities are those of the client it rebuilds, so none is new here.
  if (same) {
    return [{ file, source: relinkSource(id, same.id, record) }, register()];
  }
  return [{ file, source: withRecord(newGenerationSource(id, {}, ""), record) }, register()];
}
