/**
 * The key label repair: makes the client show a key as the key itself. The
 * official client shows K as L, 1 as 2 and W as X in every menu.
 *
 * The key-name function (Gw/Const/Programmer/ConstKey.cpp) asks the platform
 * layer for the character a key types, shows it when it is printable, and
 * falls back to the key's own translated name when the answer is zero. The
 * web platform's answer is one statement, `return key + 1`. Its keys already
 * are the characters: the input table the same layer registers numbers A to Z
 * 65 to 90, 0 to 9 48 to 57 and F1 to F12 32 to 43. So every letter and digit
 * shows its neighbour, and F1 shows `!`.
 *
 * The repair replaces that one answer: a letter or digit is its own character
 * and every other key answers zero, which selects the client's own name for
 * it. Only labels ask this function, so key input is untouched.
 *
 * The proof locates the key-name function by its relocation-aware fingerprint,
 * follows its call to the exact `key + 1` body, requires that call to be the
 * helper's only use in the module, and reads the numbering from the input
 * table. A build where any of this changed is refused and keeps its labels.
 */
import { createHash } from "node:crypto";
import { ProofRefusal, refusedOrRethrow } from "./stage-refusal.js";
import {
  concat,
  encodeCode,
  encodeSection,
  sectionById,
  splitSections,
  valueTypeName,
  WASM_HEADER,
  type Section,
} from "../../main/core/wasm-binary.js";
import type { ModuleShape } from "./enhancement-evidence-types.js";
import { functionBody, wasmEvidence } from "./wasm-evidence.js";
import { roleFingerprint, roleProofView, type RoleProofView } from "./role-fingerprint.js";
import { i32Const, localGet, op } from "./wasm-emit.js";

declare const WebAssembly: {
  validate(bytes: Uint8Array): boolean;
};

export const KEY_LABEL_REPAIR_TRANSFORM_ABI = 1;

/** The key-name function, identical in every retained client through f2a2b07c9c56. */
const KEY_NAME = Object.freeze({
  bodyLength: 1_318,
  signature: "i32=>i32",
  fingerprint: "5d65bd0f765487a69332d1ffe614bde6eb9254c546dd47da705a88f3cd6c15df",
  /** Where it asks for the key's character. */
  characterCall: 76,
});

/** `return key + 1`. */
const DEFECT = concat(op(0), localGet(0), i32Const(1), op(0x6a, 0x0b));

/** `return isDigit(key) || isLetter(key) ? key : 0`. */
const REPAIR = concat(
  op(0),
  localGet(0), i32Const(0),
  localGet(0), i32Const(48), op(0x6b), i32Const(10), op(0x49),
  localGet(0), i32Const(65), op(0x6b), i32Const(26), op(0x49),
  op(0x72, 0x1b, 0x0b),
);

/** The input table: `{ i32 key; char name[16] }`, and where each run of it starts. */
const RECORD_SIZE = 20;
const FUNCTION_KEYS_RECORD = 43;
const characters = (first: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => String.fromCharCode(first.charCodeAt(0) + index));
const RUNS: readonly Readonly<{ record: number; key: number; names: readonly string[] }>[] = [
  { record: FUNCTION_KEYS_RECORD, key: 32, names: Array.from({ length: 12 }, (_, index) => `F${index + 1}`) },
  { record: 55, key: 48, names: characters("0", 10) },
  { record: 75, key: 65, names: characters("A", 26) },
  { record: 101, key: 65, names: characters("a", 26) },
];

export const KEY_LABEL_REPAIR_PROOF_SHA256 = createHash("sha256").update(JSON.stringify({
  keyName: KEY_NAME,
  defect: [...DEFECT],
  repair: [...REPAIR],
  recordSize: RECORD_SIZE,
  runs: RUNS,
  contract: "key-name-sole-caller-input-table-numbering-v1",
})).digest("hex");

/** What production rewrites, bound to the exact body the proof located. */
export interface KeyLabelRepairBuild {
  readonly proofSha256: string;
  /** The platform's key-to-character function. */
  readonly characterFunctionIndex: number;
  /** The one input this build was proved on -> the exact hash this stage produces. */
  readonly derivations: Readonly<Record<string, string>>;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const isSha256 = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);

function fail(message: string): never {
  throw new ProofRefusal(`key label repair: ${message}`);
}

export function keyLabelRepairOutputSha256(build: KeyLabelRepairBuild, inputSha256: string): string | null {
  return build.derivations[inputSha256] ?? null;
}

/** Validate a record that crossed the isolated-process boundary. */
export function isKeyLabelRepairBuild(value: unknown, inputSha256: string): value is KeyLabelRepairBuild {
  if (!value || typeof value !== "object") return false;
  const build = value as Partial<KeyLabelRepairBuild>;
  return build.proofSha256 === KEY_LABEL_REPAIR_PROOF_SHA256
    && Number.isSafeInteger(build.characterFunctionIndex)
    && build.characterFunctionIndex! >= 0
    && !!build.derivations
    && typeof build.derivations === "object"
    && Object.keys(build.derivations).length === 1
    && isSha256(build.derivations[inputSha256]);
}

/** A function's signature in value type names, such as `i32=>i32`. */
function signatureOf(module: ModuleShape, functionIndex: number): string | null {
  const typeIndex = module.functionTypeIndices[functionIndex];
  const type = typeIndex === undefined ? undefined : module.types[typeIndex];
  return type
    ? `${type.params.map(valueTypeName).join(",")}=>${type.results.map(valueTypeName).join(",")}`
    : null;
}

function keyNameFunction(view: RoleProofView): number | null {
  const { module } = view;
  const matches: number[] = [];
  for (let index = module.functionImportCount; index < module.functionTypeIndices.length; index += 1) {
    if (
      functionBody(module, index).byteLength === KEY_NAME.bodyLength
      && signatureOf(module, index) === KEY_NAME.signature
      && roleFingerprint(view, index) === KEY_NAME.fingerprint
    ) matches.push(index);
  }
  return matches.length === 1 ? matches[0]! : null;
}

function inputRecord(key: number, name: string): Uint8Array {
  const record = new Uint8Array(RECORD_SIZE);
  new DataView(record.buffer).setInt32(0, key, true);
  record.set(new TextEncoder().encode(name), 4);
  return record;
}

/** Whether the one input table in the module numbers keys by their character. */
function provesNumbering(view: RoleProofView): boolean {
  const { data } = view.evidence;
  const functionKeys = data.addresses(inputRecord(32, "F1"));
  if (functionKeys.length !== 1) return false;
  const start = functionKeys[0]! - FUNCTION_KEYS_RECORD * RECORD_SIZE;
  // The registrar walks the table from its first name.
  const readers = [...view.decoded.values()].filter((entry) =>
    entry.constantSites.some((site) => site.value === start + 4));
  return readers.length === 1 && RUNS.every(({ record, key, names }) =>
    names.every((name, index) => {
      const bytes = data.readBytes(start + (record + index) * RECORD_SIZE, RECORD_SIZE);
      return !!bytes && sameBytes(bytes, inputRecord(key + index, name));
    }));
}

function prove(view: RoleProofView): number | null {
  const { module } = view;
  const keyName = keyNameFunction(view);
  if (keyName === null) return null;
  const helper = [...view.decoded.get(keyName)!.callSites]
    .find(([, sites]) => sites.some((site) => site.offset === KEY_NAME.characterCall))?.[0];
  if (
    helper === undefined
    || helper < module.functionImportCount
    || signatureOf(module, helper) !== "i32=>i32"
    || !sameBytes(functionBody(module, helper), DEFECT)
    || (view.evidence.tableRelations.get(helper) ?? []).length > 0
    || module.exports.some((entry) => entry.kind === 0 && entry.index === helper)
  ) return null;
  const calls = [...view.decoded.values()].flatMap((entry) => entry.callSites.get(helper) ?? []);
  return calls.length === 1 && provesNumbering(view) ? helper : null;
}

/** Prove `input` and return the build with the module it produces, or null when it does not prove. */
export function deriveKeyLabelRepairStage(
  input: Uint8Array,
): Readonly<{ build: KeyLabelRepairBuild; output: Uint8Array }> | null {
  try {
    const evidence = wasmEvidence(input);
    if (!evidence) return null;
    const characterFunctionIndex = prove(roleProofView(evidence));
    if (characterFunctionIndex === null) return null;
    const proved = { proofSha256: KEY_LABEL_REPAIR_PROOF_SHA256, characterFunctionIndex };
    const output = rewriteWithBuild(input, { ...proved, derivations: {} });
    return Object.freeze({
      build: Object.freeze({ ...proved, derivations: Object.freeze({ [evidence.inputSha256]: sha256(output) }) }),
      output,
    });
  } catch (error) {
    return refusedOrRethrow(error);
  }
}

/**
 * The rewrite itself, against a build supplied rather than proved here. The
 * production caller supplies the isolated verifier's record, so the body it
 * names is checked again before it is replaced.
 */
export function rewriteWithBuild(input: Uint8Array, build: KeyLabelRepairBuild): Uint8Array {
  const evidence = wasmEvidence(input);
  if (!evidence) fail("invalid or unsupported input module");
  const module = evidence.moduleView();
  const at = build.characterFunctionIndex - module.functionImportCount;
  if (at < 0 || at >= module.bodies.length || !sameBytes(module.bodies[at]!, DEFECT)) {
    fail(`function ${build.characterFunctionIndex} is not the certified body`);
  }
  const bodies = [...module.bodies];
  bodies[at] = REPAIR;
  const sections = splitSections(input);
  if (!sectionById(sections, 10)) fail("module has no code section");
  const output = concat(
    WASM_HEADER,
    ...sections.map((section): Section => (section.id === 10 ? { id: 10, body: encodeCode(bodies) } : section)).map(encodeSection),
  );
  if (!WebAssembly.validate(output)) fail("rewritten module failed validation");
  return output;
}
