/**
 * `certification review --apply` edits generation-file source. A wrong edit
 * would drop reviewed facts, put a draft outside `facts`, or register a file
 * the generation list never reads; each case imports the written source back.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { REVIEWED_GENERATIONS, type ClientGeneration } from "../../app/client/certification/reviewed-facts.js";
import {
  newGenerationSource,
  registerGeneration,
  reviewDraftWrites,
  withDraftedAlternatives,
  withDraftedEffectBodies,
} from "../../app/tools-cli/generation-file.js";
import { recordProfiles, recordWrites, type DerivedRecord } from "../../app/tools-cli/generation-record.js";
import type { KnownEnhancementBuild } from "../../app/client/certification/enhancement-build-model.js";

const DIRECTORY = "app/client/certification";
const LITERAL = "1111111111111111111111111111111111111111111111111111111111111111";
const DRAFT = {
  [LITERAL]: ["2222222222222222222222222222222222222222222222222222222222222222",
    { bodyLength: 40, fingerprint: "3333333333333333333333333333333333333333333333333333333333333333" }],
};
const NOTE = "Review 2099-01-01-000000000000: the same function in the same role.";
const EFFECTS = { [LITERAL]: "4444444444444444444444444444444444444444444444444444444444444444" };

function isGeneration(value: unknown): value is ClientGeneration {
  return !!value && typeof value === "object" && "id" in value && typeof value.id === "string"
    && "builds" in value && Array.isArray(value.builds);
}

/** What a written source exports, read back through a real import, and its output hashes. */
async function exportedBy(source: string): Promise<{ value: unknown; outputs: unknown }> {
  const directory = await mkdtemp(path.join(tmpdir(), "generation-file-"));
  try {
    const file = path.join(directory, "reviewed-client.ts");
    await writeFile(file, source);
    const exported: Record<string, unknown> = await import(pathToFileURL(file).href);
    const [value] = Object.values(exported);
    const outputs = isGeneration(value) ? value.builds[0]?.outputSha256
      : !!value && typeof value === "object" && "outputSha256" in value ? value.outputSha256 : undefined;
    return { value, outputs };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function generationIn(source: string): Promise<ClientGeneration> {
  const { value } = await exportedBy(source);
  assert.ok(isGeneration(value));
  return value;
}

const NOVEMBER_3 = `${DIRECTORY}/reviewed-client-2026-11-03-f2a2b07c9c56.ts`;
const withoutAlternatives = (source: string) =>
  source.replace(/\n {2}\/\/ Alternatives to reviewed reference literals[^\n]*\n {2}alternatives: \{\n[\s\S]*?\n {2}\},/u, "");

for (const [name, file, edit, existing] of [
  ["a facts block with alternatives keeps them", NOVEMBER_3, (source: string) => source, 1],
  ["a facts block without alternatives gets them", NOVEMBER_3, withoutAlternatives, 0],
  ["a generation without facts gets a facts block", `${DIRECTORY}/reviewed-client-2026-10-01-7b4c3548d670.ts`,
    (source: string) => source, 0],
] as const) {
  test(`review --apply: ${name}`, async () => {
    const source = edit(await readFile(file, "utf8"));
    const before = await generationIn(source);
    assert.equal(Object.keys(before.facts?.alternatives ?? {}).length, existing);
    const after = await generationIn(withDraftedAlternatives(source, DRAFT, NOTE));
    assert.deepEqual(after.facts?.alternatives, { ...before.facts?.alternatives, ...DRAFT });
    assert.deepEqual({ ...after, facts: { ...after.facts, alternatives: undefined } },
      { ...before, facts: { ...before.facts, alternatives: undefined } });
  });
}

test("review --apply refuses a literal the file already lists", async () => {
  const once = withDraftedAlternatives(await readFile(NOVEMBER_3, "utf8"), DRAFT, NOTE);
  assert.throws(() => withDraftedAlternatives(once, DRAFT, NOTE), /already lists alternatives for 1{64}/u);
  assert.throws(() => withDraftedEffectBodies(once, EFFECTS, NOTE), /already lists playerEffectBodies/u);
});

test("review --apply adds player-effect bodies to a generation and keeps the rest", async () => {
  const source = await readFile(`${DIRECTORY}/reviewed-client-2026-08-build-1eb07e32.ts`, "utf8");
  const before = await generationIn(source);
  const after = await generationIn(withDraftedEffectBodies(source, EFFECTS, NOTE));
  assert.deepEqual(after, { ...before, playerEffectBodies: EFFECTS });
});

test("review --apply creates and registers a generation the client did not have", async () => {
  const created = await generationIn(newGenerationSource("2099-01-01-000000000000", DRAFT, NOTE, EFFECTS));
  assert.deepEqual(created, {
    id: "2099-01-01-000000000000", builds: [], identities: {}, playerEffectBodies: EFFECTS, facts: { alternatives: DRAFT },
  });
  const effectsOnly = await generationIn(newGenerationSource("2099-01-01-000000000000", {}, NOTE, EFFECTS));
  assert.deepEqual(effectsOnly, { id: "2099-01-01-000000000000", builds: [], identities: {}, playerEffectBodies: EFFECTS });
  const registered = registerGeneration(await readFile(`${DIRECTORY}/reviewed-facts.ts`, "utf8"), "2099-01-01-000000000000");
  assert.match(registered,
    /import \{ NOVEMBER_3_FACTS \} from "\.\/reviewed-client-2026-11-03-f2a2b07c9c56\.js";\nimport \{ CLIENT_2099_01_01_000000000000_FACTS \} from "\.\/reviewed-client-2099-01-01-000000000000\.js";\n/u);
  assert.match(registered, /\n {2}NOVEMBER_3_FACTS,\n {2}CLIENT_2099_01_01_000000000000_FACTS,\n\]\);/u);
});

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const readOrNull = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
const NOVEMBER_3_DRAFT = {
  id: "2026-11-03-f2a2b07c9c56",
  candidateSha256: "9e50eae9204aad6a8c5137cb18af23efe09296a94d92a994fa974716be9804d5",
  features: { [LITERAL]: ["quickItemMove"] },
  alternatives: DRAFT,
  playerEffectBodies: null,
};

// Each refusal guards a way a draft file could write the wrong thing: a note
// comment carrying arbitrary text, facts drafted from another client, a
// client registered as newer than one released after it, or edits landing
// relative to wherever the command ran.
for (const [name, draft, expected] of [
  ["applies a draft for the client its generation lists", NOVEMBER_3_DRAFT,
    { files: [NOVEMBER_3], note: "// Review 2026-11-03-f2a2b07c9c56 (quickItemMove): the same function in the same role." }],
  ["refuses a feature id outside the reviewed features",
    { ...NOVEMBER_3_DRAFT, features: { [LITERAL]: ["quickItemMove */ evil(); /*"] } }, /not a reviewed feature/u],
  ["refuses a draft made from a client the generation does not list",
    { ...NOVEMBER_3_DRAFT, candidateSha256: "5".repeat(64) }, /does not list/u],
  ["registers a new client before the generations released after it",
    { ...NOVEMBER_3_DRAFT, id: "2026-10-15-aaaaaaaaaaaa" },
    { files: [`${DIRECTORY}/reviewed-client-2026-10-15-aaaaaaaaaaaa.ts`, `${DIRECTORY}/reviewed-facts.ts`],
      note: "\n  OCTOBER_1_FACTS,\n  CLIENT_2026_10_15_AAAAAAAAAAAA_FACTS,\n  OCTOBER_22_FACTS,\n" }],
] as const) {
  test(`review --apply ${name}`, () => {
    const cwd = process.cwd();
    process.chdir(tmpdir());
    try {
      const apply = () => reviewDraftWrites(draft, REVIEWED_GENERATIONS, readOrNull);
      if (expected instanceof RegExp) {
        assert.throws(apply, expected);
        return;
      }
      const writes = apply();
      assert.deepEqual(writes.map((write) => write.file), expected.files.map((file) => path.join(ROOT, file)));
      assert.ok(writes.at(-1)?.source.includes(expected.note));
    } finally {
      process.chdir(cwd);
    }
  });
}

// `certification record` writes what a maintainer used to retype. A wrong edit
// would pin the hashes of another record, or lose a fact on the way to source.
const readSource = (file: string) => readOrNull(path.isAbsolute(file) ? file : path.join(ROOT, file));
const NOVEMBER = REVIEWED_GENERATIONS.at(-1)!;
const derived = (build: KnownEnhancementBuild, identities: DerivedRecord["identities"] = {}): DerivedRecord => ({
  build, outputSha256: build.outputSha256, memoryCodeSha256: "6".repeat(64), identities,
});

test("record replaces only the output hashes of a client that is already reviewed", async () => {
  // The August test data names no retained client, so no command can derive it.
  for (const generation of REVIEWED_GENERATIONS.slice(1)) {
    const build = generation.builds[0]!;
    const outputs = Object.fromEntries(Object.keys(build.outputSha256).map((profile) => [profile, "7".repeat(64)]));
    const [same] = recordWrites("ignored", derived(build), REVIEWED_GENERATIONS, readSource);
    assert.equal(same!.source, readSource(same!.file), `${generation.id}: unchanged hashes leave the file as it is`);
    const [moved] = recordWrites("ignored", { ...derived(build), outputSha256: outputs }, REVIEWED_GENERATIONS, readSource);
    assert.deepEqual((await exportedBy(moved!.source)).outputs, outputs, generation.id);
    assert.equal(moved!.source.replaceAll(/"[0-9a-f]{64}"/gu, ""), same!.source.replaceAll(/"[0-9a-f]{64}"/gu, ""));
  }
  assert.throws(() => recordWrites("ignored", { ...derived(NOVEMBER.builds[0]!), outputSha256: {} },
    REVIEWED_GENERATIONS, readSource), /no longer derives/u);
});

test("record drafts a complete record for a new client", async () => {
  const id = "2099-01-01-000000000000";
  // The applied review registered it with no record; it pins what the newest record pins.
  const reviewed = [...REVIEWED_GENERATIONS, { id, builds: [], identities: {} }];
  assert.deepEqual(recordProfiles(NOVEMBER.builds[0]!, reviewed), Object.keys(NOVEMBER.builds[0]!.outputSha256));
  const build = { ...NOVEMBER.builds[0]!, sha256: "8".repeat(64), tableSlot: 1 };
  const identities = { [LITERAL]: ["9".repeat(64)] };
  const [file, registry] = recordWrites(id, derived(build, identities), REVIEWED_GENERATIONS, readSource);
  assert.deepEqual(await generationIn(file!.source), { id, builds: [build], memoryCodeSha256: "6".repeat(64), identities });
  assert.match(registry!.source, /CLIENT_2099_01_01_000000000000_FACTS,\n\]\);/u);
  assert.throws(() => recordWrites(id, derived(build), REVIEWED_GENERATIONS, (path) =>
    path === file!.file ? file!.source : readSource(path)), /already holds a record/u);
});

test("record writes a same-day rebuild as a reference to the client it rebuilds", async () => {
  const build = { ...NOVEMBER.builds[0]!, sha256: "8".repeat(64), buildId: 7 };
  const [file] = recordWrites("2099-01-01-000000000000",
    { ...derived(build, { [LITERAL]: ["9".repeat(64)] }), memoryCodeSha256: NOVEMBER.memoryCodeSha256! }, REVIEWED_GENERATIONS, readSource);
  assert.deepEqual((await exportedBy(file!.source)).value, {
    id: "2099-01-01-000000000000", relinkOf: NOVEMBER.id, sha256: "8".repeat(64),
    outputSha256: build.outputSha256, buildId: 7, memoryCodeSha256: NOVEMBER.memoryCodeSha256,
  });
});
