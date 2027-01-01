/**
 * The shader scale repair: makes the client apply the result scale its
 * materials ask for. In the official client many lit surfaces are half as
 * bright as on Windows.
 *
 * The client translates its Direct3D 9 pixel shaders to GLSL
 * (Engine/Gr/Gles3/GlShaderGlsl.cpp). An instruction can scale its result
 * (`_x2`, `_x4`, `_x8`, `_d2` and so on) and then limit it to 0..1 (`_sat`).
 * The writer function chooses the right factor and passes it on, but its format
 * ends in a fixed `* 2.0`, so `_x4` doubles and `_d2` doubles instead of
 * halving. The parser function also drops `_sat` from every scaled instruction.
 *
 * The repair changes three things:
 * - the format takes the factor that is already passed;
 * - the parser records `_sat` for scaled instructions too;
 * - the writer limits the value itself only when there is no scale, as before,
 *   and otherwise writes the limit after the scale, with its own line format.
 *
 * The proof locates both functions by their relocation-aware fingerprints,
 * which cover every text they use, and requires that the format text exists
 * once and that the writer is its one user. A build where any of this changed
 * is refused and runs without the repair.
 */
import { createHash } from "node:crypto";
import { ProofRefusal, refusedOrRethrow } from "./stage-refusal.js";
import {
  concat,
  encodeCode,
  encodeSection,
  indexOfBytes,
  readUleb,
  sectionById,
  splitSections,
  valueTypeName,
  WASM_HEADER,
  type Section,
} from "../../main/core/wasm-binary.js";
import type { ModuleShape } from "./enhancement-evidence-types.js";
import { functionBody, wasmEvidence } from "./wasm-evidence.js";
import { roleFingerprint, roleProofView, type RoleProofView } from "./role-fingerprint.js";
import { i32Const, i32Load, i32Store, localGet, localSet, op } from "./wasm-emit.js";

declare const WebAssembly: {
  validate(bytes: Uint8Array): boolean;
};

export const SHADER_SCALE_REPAIR_TRANSFORM_ABI = 1;

interface FunctionShape {
  readonly signature: string;
  readonly bodyLength: number;
  readonly fingerprint: string;
}

/** Measured on client build b19f16fd415b. */
const PARSER: FunctionShape = Object.freeze({
  signature: "i32,i32,i32,i32=>i32",
  bodyLength: 2_471,
  fingerprint: "0a446f0b50b2a8e4b0bf99d12b4b3e3631fcff0f5cea7aee66bbbd1681460e8d",
});
const WRITER: FunctionShape = Object.freeze({
  signature: "i32,i32,i32,i32,i32,i32,i32=>",
  bodyLength: 971,
  fingerprint: "d738b9b2524a7f8a269f5eb824d5a42af0b7cbdf2770e5338d8411bda09d3b89",
});

const ascii = (value: string): Uint8Array => new TextEncoder().encode(value);
const FIXED_FORMAT = ascii("%s%s = %s%s * 2.0;\0");
const SCALED_FORMAT = ascii("%s%s = %s%s * %s;\0\0");
const LIMIT_FORMAT = ascii("%s%s = %s(%s)%s%s;\0");
const LIMIT_HEAD = ascii("clamp(\0");
const LIMIT_TAIL = ascii(", 0.0, 1.0)\0");

const CALL = 0x10;

/** Fields of the translator: the instruction's limit flag and its scale. */
const LIMIT_FIELD = 2_092;
const SCALE_FIELD = 2_100;

/** `limit = (scale == 0) & (token >> 20)`, where local 9 is the scale and 1 the token. */
const PARSED_LIMIT = concat(
  localGet(9), op(0x45), localGet(1), i32Const(20), op(0x76, 0x71), i32Store(LIMIT_FIELD),
);
/** `limit = (token >> 20) & 1`. */
const PARSED_LIMIT_REPAIR = concat(
  localGet(1), i32Const(20), op(0x76), i32Const(1), op(0x71), i32Store(LIMIT_FIELD),
);

/** `limited = this.limit`, before the writer builds the unscaled line. */
const WRITTEN_LIMIT = concat(localGet(0), i32Load(LIMIT_FIELD), localSet(1));
/** `limited = this.limit & ((this.scale & 15) == 0)`. */
const WRITTEN_LIMIT_REPAIR = concat(
  localGet(0), i32Load(LIMIT_FIELD),
  localGet(0), i32Load(SCALE_FIELD), i32Const(15), op(0x71, 0x45, 0x71),
  localSet(1),
);

interface Texts {
  readonly scaled: number;
  readonly limit: number;
  readonly limitHead: number;
  readonly limitTail: number;
}

/**
 * The scaled line is `writeLine(this, format, frame + 16)`. The linker pads the
 * format's address, so the decoded constant finds it and this follows it.
 */
const SCALED_LINE_ARGUMENTS = concat(localGet(7), i32Const(16), op(0x6a));

/**
 * `if (this.limit) writeLine(this, "%s%s = %s(%s)%s%s;", frame + 48)`. The
 * frame still holds the arguments of the unscaled line, whose name and mask
 * (locals 9 and 8) are the same. Only the value and the limit change.
 */
const limitLine = (texts: Texts, callWriteLine: Uint8Array): Uint8Array => concat(
  localGet(0), i32Load(LIMIT_FIELD), op(0x04, 0x40),
  localGet(7), i32Const(texts.limitHead), i32Store(56),
  localGet(7), localGet(9), i32Store(60),
  localGet(7), localGet(8), i32Store(64),
  localGet(7), i32Const(texts.limitTail), i32Store(68),
  localGet(0), i32Const(texts.limit), localGet(7), i32Const(48), op(0x6a), callWriteLine,
  op(0x0b),
);

export const SHADER_SCALE_REPAIR_PROOF_SHA256 = createHash("sha256").update(JSON.stringify({
  parser: PARSER,
  writer: WRITER,
  formats: [FIXED_FORMAT, SCALED_FORMAT, LIMIT_FORMAT, LIMIT_HEAD, LIMIT_TAIL].map((text) => [...text]),
  parsed: [[...PARSED_LIMIT], [...PARSED_LIMIT_REPAIR]],
  written: [[...WRITTEN_LIMIT], [...WRITTEN_LIMIT_REPAIR]],
  contract: "parser-writer-sole-format-user-v1",
})).digest("hex");

/** What production rewrites, bound to the exact functions the proof located. */
export interface ShaderScaleRepairBuild {
  readonly proofSha256: string;
  readonly parserFunctionIndex: number;
  readonly writerFunctionIndex: number;
  /** The one input this build was proved on -> the exact hash this stage produces. */
  readonly derivations: Readonly<Record<string, string>>;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const isSha256 = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isIndex = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;

function fail(message: string): never {
  throw new ProofRefusal(`shader scale repair: ${message}`);
}

export function shaderScaleRepairOutputSha256(build: ShaderScaleRepairBuild, inputSha256: string): string | null {
  return build.derivations[inputSha256] ?? null;
}

/** Validate a record that crossed the isolated-process boundary. */
export function isShaderScaleRepairBuild(value: unknown, inputSha256: string): value is ShaderScaleRepairBuild {
  if (!value || typeof value !== "object") return false;
  const build = value as Partial<ShaderScaleRepairBuild>;
  return build.proofSha256 === SHADER_SCALE_REPAIR_PROOF_SHA256
    && isIndex(build.parserFunctionIndex)
    && isIndex(build.writerFunctionIndex)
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

function uniqueFunction(view: RoleProofView, role: FunctionShape): number | null {
  const { module } = view;
  const matches: number[] = [];
  for (let index = module.functionImportCount; index < module.functionTypeIndices.length; index += 1) {
    if (
      functionBody(module, index).byteLength === role.bodyLength
      && signatureOf(module, index) === role.signature
      && roleFingerprint(view, index) === role.fingerprint
    ) matches.push(index);
  }
  return matches.length === 1 ? matches[0]! : null;
}

function prove(view: RoleProofView): Readonly<{ parser: number; writer: number }> | null {
  const parser = uniqueFunction(view, PARSER);
  const writer = uniqueFunction(view, WRITER);
  if (parser === null || writer === null) return null;
  const formats = view.evidence.data.addresses(FIXED_FORMAT);
  if (formats.length !== 1) return null;
  const users = [...view.decoded.values()].filter((entry) =>
    entry.constantSites.some((site) => site.value === formats[0]));
  return users.length === 1 && users[0]!.functionIndex === writer ? { parser, writer } : null;
}

/** Prove `input` and return the build with the module it produces, or null when it does not prove. */
export function deriveShaderScaleRepairStage(
  input: Uint8Array,
): Readonly<{ build: ShaderScaleRepairBuild; output: Uint8Array }> | null {
  try {
    const evidence = wasmEvidence(input);
    if (!evidence) return null;
    const functions = prove(roleProofView(evidence));
    if (!functions) return null;
    const proved = {
      proofSha256: SHADER_SCALE_REPAIR_PROOF_SHA256,
      parserFunctionIndex: functions.parser,
      writerFunctionIndex: functions.writer,
    };
    const output = rewriteWithBuild(input, { ...proved, derivations: {} });
    return Object.freeze({
      build: Object.freeze({ ...proved, derivations: Object.freeze({ [evidence.inputSha256]: sha256(output) }) }),
      output,
    });
  } catch (error) {
    return refusedOrRethrow(error);
  }
}

/** `bytes` with its one occurrence of `from` replaced. */
function replaceOnce(bytes: Uint8Array, from: Uint8Array, to: Uint8Array, what: string): Uint8Array {
  const at = indexOfBytes(bytes, from);
  if (at < 0 || indexOfBytes(bytes, from, at + 1) >= 0) fail(`${what} is not the certified code`);
  return concat(bytes.subarray(0, at), to, bytes.subarray(at + from.byteLength));
}

/**
 * The rewrite itself, against a build supplied rather than proved here. The
 * production caller supplies the isolated verifier's record, so every statement
 * is matched again before it is replaced.
 */
export function rewriteWithBuild(input: Uint8Array, build: ShaderScaleRepairBuild): Uint8Array {
  const evidence = wasmEvidence(input);
  if (!evidence) fail("invalid or unsupported input module");
  const module = evidence.moduleView();
  const bodies = [...module.bodies];
  const rewrite = (index: number, edit: (body: Uint8Array) => Uint8Array): void => {
    const body = bodies[index - module.functionImportCount];
    if (!body) fail(`function ${index} does not exist`);
    bodies[index - module.functionImportCount] = edit(body);
  };
  const address = (text: Uint8Array): number => {
    const found = evidence.data.addresses(text);
    if (found.length !== 1) fail("a line format is not unique");
    return found[0]!;
  };
  const texts: Texts = {
    scaled: address(FIXED_FORMAT),
    limit: address(LIMIT_FORMAT),
    limitHead: address(LIMIT_HEAD),
    limitTail: address(LIMIT_TAIL),
  };
  rewrite(build.parserFunctionIndex, (body) => replaceOnce(body, PARSED_LIMIT, PARSED_LIMIT_REPAIR, "the parsed limit"));
  rewrite(build.writerFunctionIndex, (body) => {
    const sites = evidence.decodeFunctions([])
      .find((entry) => entry.functionIndex === build.writerFunctionIndex)?.constantSites
      .filter((site) => site.value === texts.scaled) ?? [];
    const from = sites.length === 1 ? sites[0]!.operandEnd : body.byteLength;
    const start = from + SCALED_LINE_ARGUMENTS.byteLength;
    if (indexOfBytes(body, SCALED_LINE_ARGUMENTS, from) !== from || body[start] !== CALL) {
      fail("the scaled line is not the certified code");
    }
    const cursor = { offset: start + 1 };
    readUleb(body, cursor);
    const withLimit = concat(
      body.subarray(0, cursor.offset),
      limitLine(texts, body.subarray(start, cursor.offset)),
      body.subarray(cursor.offset),
    );
    return replaceOnce(withLimit, WRITTEN_LIMIT, WRITTEN_LIMIT_REPAIR, "the written limit");
  });
  const sections = splitSections(input);
  if (!sectionById(sections, 10) || !sectionById(sections, 11)) fail("module has no code or data section");
  const output = concat(
    WASM_HEADER,
    ...sections.map((section): Section => (
      section.id === 10 ? { id: 10, body: encodeCode(bodies) }
        : section.id === 11 ? { id: 11, body: replaceOnce(section.body, FIXED_FORMAT, SCALED_FORMAT, "the scale format") }
          : section
    )).map(encodeSection),
  );
  if (!WebAssembly.validate(output)) fail("rewritten module failed validation");
  return output;
}
