/**
 * The sound decode repair: makes the client's two MP3 tasks free their
 * decoder's seek index, so sound no longer fills the 2 GB heap.
 *
 * Both tasks (Engine/Sound/SndThread.cpp) hold a minimp3 `mp3dec_ex_t` and
 * never call `mp3dec_ex_close`. Opening a decoder builds a seek index through
 * a callback that reallocates `index.frames` (`+6680` in the decoder), so an
 * open leaves a block of 64 KiB or more behind.
 * - `HDecodeTask` (short sounds, decoder at `this + 88`) opens once, in its
 *   constructor. Found and measured by foogw (gwonmac/gwonmac#20).
 * - The streaming task (music and ambience, decoder at `this + 72`) opens when
 *   it starts and opens the same decoder again each time a looping sound
 *   reaches its end.
 *
 * The repair inserts statements and moves nothing:
 * - the decode constructor and the streaming factory first zero
 *   `index.frames`, because the open returns before clearing the decoder when
 *   it refuses its arguments;
 * - the streaming task frees and zeroes it directly before each open;
 * - the destructors first `free(index.frames)`.
 *
 * The proof locates every role by its relocation-aware fingerprint and checks
 * how they connect: each task's functions share its vtable, each passes its
 * decoder to the open, the open has no other caller, registers the index
 * callback and clears 11,424 bytes, and the callback is the only function in
 * the module that touches `+6680`, so nothing else frees the index. A build
 * where any of this changed is refused and runs without the repair.
 */
import { createHash } from "node:crypto";
import { ProofRefusal, refusedOrRethrow } from "./stage-refusal.js";
import {
  concat,
  encodeCode,
  encodeSection,
  readUleb,
  sectionById,
  splitSections,
  valueTypeName,
  WASM_HEADER,
  type Section,
} from "../../main/core/wasm-binary.js";
import type { ModuleShape } from "./enhancement-evidence-types.js";
import type { DecodedFunction } from "./enhancement-evidence-types.js";
import { functionBody, wasmEvidence } from "./wasm-evidence.js";
import { roleFingerprint, roleProofView, type RoleProofView } from "./role-fingerprint.js";
import type { RelocationSpan } from "./semantic-proof.js";
import { call, i32Const, i32Load, i32Store, localGet } from "./wasm-emit.js";

declare const WebAssembly: {
  validate(bytes: Uint8Array): boolean;
};

export const SOUND_DECODE_REPAIR_TRANSFORM_ABI = 2;

/** Where the task keeps its decoder, and where the decoder keeps `index.frames`. */
export const DECODE_TASK_DECODER_OFFSET = 88;
export const DECODER_INDEX_FRAMES_OFFSET = 6_680;
/** `this->decoder.index.frames`, as the inserted statements address it. */
export const DECODE_TASK_INDEX_FRAMES_OFFSET = DECODE_TASK_DECODER_OFFSET + DECODER_INDEX_FRAMES_OFFSET;
/** The same field in the streaming task, which keeps its decoder at `+72`. */
export const STREAM_TASK_DECODER_OFFSET = 72;
export const STREAM_TASK_INDEX_FRAMES_OFFSET = STREAM_TASK_DECODER_OFFSET + DECODER_INDEX_FRAMES_OFFSET;
/** `sizeof` the streaming task, as its factory allocates it. */
const STREAM_TASK_SIZE = 52_248;
/** `sizeof(mp3dec_ex_t)`: what the open clears before it builds the index. */
const DECODER_SIZE = 11_424;

type Role = "destructor" | "deletingDestructor" | "constructor" | "open" | "indexCallback"
  | "streamDestructor" | "streamDeletingDestructor" | "streamStart" | "streamFill" | "streamFactory";

interface RoleSpec {
  readonly bodyLength: number;
  readonly signature: string;
  readonly fingerprint: string;
}

/** Identical in every retained client from before August 26 through f2a2b07c9c56. */
const ROLE_SPECS: Readonly<Record<Role, RoleSpec>> = Object.freeze({
  destructor: { bodyLength: 34, signature: "i32=>i32", fingerprint: "d084c036aeb94451994dbd3214708e8ef67fd56f2b53dd31e2b5674519cd9532" },
  deletingDestructor: { bodyLength: 44, signature: "i32=>", fingerprint: "ff8db6b5e766f8170cfff3f43e287891d16279c98fff59f43cece6c5ca51ba72" },
  constructor: { bodyLength: 423, signature: "i32,i32,i32,i32,i32,i32,i32=>i32", fingerprint: "4b1202d9d9239ca85afe3def3c7dbd0a5bd413b3d90c3102949cd72c0c0ed2b7" },
  open: { bodyLength: 288, signature: "i32,i32,i32,i32=>i32", fingerprint: "d9ce3129ef9b0e98f2fb684baeeb6f4ba3ffda71228e8d16a2e1f61aaeef0fad" },
  indexCallback: { bodyLength: 666, signature: "i32,i32,i32,i32,i32,i64,i32=>i32", fingerprint: "b2360619b9c15a37ed68f9b220b1b583a8c3d2c3abaafbffe342eec6ed14a9d8" },
  streamDestructor: { bodyLength: 229, signature: "i32=>i32", fingerprint: "7cb893efd043ff8aa830c6e75f9fd411cfdd54ba1a026d853d1bb2ebe879c688" },
  streamDeletingDestructor: { bodyLength: 20, signature: "i32=>", fingerprint: "5acca07993d320a3508aef21579b09a53b03a989ae7ca3b08b89d1d479307e8e" },
  streamStart: { bodyLength: 110, signature: "i32=>i32", fingerprint: "c28d75545f5bbf7a221bda4cabe9b68329b7e8e5a5ac55ba67c7910bc06005c8" },
  streamFill: { bodyLength: 216, signature: "i32,i32,i32,i32=>i32", fingerprint: "25c5e6fceb713f02f0c217362b10796959cb1ce2fc3b1ab00f38064d971880a2" },
  streamFactory: { bodyLength: 372, signature: "i32,i32,i32,i32,i32=>i32", fingerprint: "77f86bae7287325ea7c31a186522d51f0a1170996b25b26d88451bc37821c961" },
});

/** Body offsets the proof reads: the open call in the constructor, the callback slot in the open. */
const CONSTRUCTOR_OPEN_CALL = 196;
const OPEN_CALLBACK_SLOT = 140;
const OPEN_DECODER_SIZE = 91;
/** The streaming task's sites: its opens, their decoder offsets, and the factory's task before it is queued. */
const STREAM_DELETE_DESTRUCTOR_CALL = 3;
const STREAM_START_DECODER = 7;
const STREAM_START_OPEN_CALL = 30;
const STREAM_FILL_DECODER = 82;
const STREAM_FILL_OPEN_CALL = 149;
const STREAM_FACTORY_SIZE = 108;
const STREAM_FACTORY_VTABLE = 290;
const STREAM_FACTORY_QUEUE_CALL = 308;
const STREAM_FACTORY_TASK_LOCAL = 7;
/** Byte offsets of the streaming task's own functions in its vtable. */
const STREAM_VTABLE = Object.freeze({
  streamDestructor: 0,
  streamDeletingDestructor: 4,
  streamStart: 20,
  streamFill: 24,
});

export const SOUND_DECODE_REPAIR_PROOF_SHA256 = createHash("sha256").update(JSON.stringify({
  roles: ROLE_SPECS,
  offsets: [DECODE_TASK_DECODER_OFFSET, DECODER_INDEX_FRAMES_OFFSET, DECODER_SIZE],
  sites: [CONSTRUCTOR_OPEN_CALL, OPEN_CALLBACK_SLOT, OPEN_DECODER_SIZE],
  stream: [STREAM_TASK_DECODER_OFFSET, STREAM_TASK_SIZE, STREAM_DELETE_DESTRUCTOR_CALL, STREAM_START_DECODER,
    STREAM_START_OPEN_CALL, STREAM_FILL_DECODER, STREAM_FILL_OPEN_CALL, STREAM_FACTORY_SIZE, STREAM_FACTORY_VTABLE,
    STREAM_FACTORY_QUEUE_CALL, STREAM_FACTORY_TASK_LOCAL, STREAM_VTABLE],
  contract: "decode-and-stream-task-vtable-open-index-callback-sole-owner-v2",
})).digest("hex");

/** What production rewrites, bound to the exact bodies the proof located. */
export interface SoundDecodeRepairBuild {
  readonly proofSha256: string;
  readonly constructorFunctionIndex: number;
  readonly destructorFunctionIndex: number;
  readonly deletingDestructorFunctionIndex: number;
  /** The module's exported `free`. */
  readonly freeFunctionIndex: number;
  /** SHA-256 of the constructor, destructor and deleting destructor bodies, before the rewrite. */
  readonly bodySha256: readonly [string, string, string];
  /** The streaming task's rewritten functions, with their body hashes in the same order. */
  readonly stream: Readonly<{
    factoryFunctionIndex: number;
    startFunctionIndex: number;
    fillFunctionIndex: number;
    destructorFunctionIndex: number;
    bodySha256: readonly [string, string, string, string];
  }>;
  /** The one input this build was proved on -> the exact hash this stage produces. */
  readonly derivations: Readonly<Record<string, string>>;
}

/** A function's signature in value type names, such as `i32,i32=>i32`. */
function signatureOf(module: ModuleShape, functionIndex: number): string | null {
  const typeIndex = module.functionTypeIndices[functionIndex];
  const type = typeIndex === undefined ? undefined : module.types[typeIndex];
  return type
    ? `${type.params.map(valueTypeName).join(",")}=>${type.results.map(valueTypeName).join(",")}`
    : null;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const isSha256 = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isIndex = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function fail(message: string): never {
  throw new ProofRefusal(`sound decode repair: ${message}`);
}

export function soundDecodeRepairOutputSha256(build: SoundDecodeRepairBuild, inputSha256: string): string | null {
  return build.derivations[inputSha256] ?? null;
}

/** Validate a record that crossed the isolated-process boundary. */
export function isSoundDecodeRepairBuild(value: unknown, inputSha256: string): value is SoundDecodeRepairBuild {
  if (!value || typeof value !== "object") return false;
  const build = value as Partial<SoundDecodeRepairBuild>;
  return build.proofSha256 === SOUND_DECODE_REPAIR_PROOF_SHA256
    && isIndex(build.constructorFunctionIndex)
    && isIndex(build.destructorFunctionIndex)
    && isIndex(build.deletingDestructorFunctionIndex)
    && isIndex(build.freeFunctionIndex)
    && Array.isArray(build.bodySha256)
    && build.bodySha256.length === 3
    && build.bodySha256.every(isSha256)
    && !!build.stream
    && typeof build.stream === "object"
    && isIndex(build.stream.factoryFunctionIndex)
    && isIndex(build.stream.startFunctionIndex)
    && isIndex(build.stream.fillFunctionIndex)
    && isIndex(build.stream.destructorFunctionIndex)
    && Array.isArray(build.stream.bodySha256)
    && build.stream.bodySha256.length === 4
    && build.stream.bodySha256.every(isSha256)
    && !!build.derivations
    && typeof build.derivations === "object"
    && Object.keys(build.derivations).length === 1
    && isSha256(build.derivations[inputSha256]);
}

/** The open's callback slot is a table index, so a relink may move it. */
function openSlotSpans(decoded: DecodedFunction): readonly RelocationSpan[] | null {
  const site = decoded.constantSites.find((entry) => entry.opcode === 0x41 && entry.offset === OPEN_CALLBACK_SLOT);
  return site
    ? [{ start: site.operandStart, end: site.operandEnd, addressClass: "function-index", role: "index-callback-slot" }]
    : null;
}

function fingerprint(view: RoleProofView, functionIndex: number, role: Role): string | null {
  if (role !== "open") return roleFingerprint(view, functionIndex);
  const decoded = view.decoded.get(functionIndex);
  const spans = decoded ? openSlotSpans(decoded) : null;
  return spans ? roleFingerprint(view, functionIndex, spans) : null;
}

function uniqueRole(view: RoleProofView, role: Role): number | null {
  const spec = ROLE_SPECS[role];
  let match: number | null = null;
  for (let index = view.module.functionImportCount; index < view.module.functionTypeIndices.length; index += 1) {
    if (
      view.module.bodies[index - view.module.functionImportCount]!.byteLength !== spec.bodyLength
      || signatureOf(view.module, index) !== spec.signature
      || fingerprint(view, index, role) !== spec.fingerprint
    ) continue;
    if (match !== null) return null;
    match = index;
  }
  return match;
}

const constantAt = (decoded: DecodedFunction, offset: number): number | null =>
  decoded.constantSites.find((site) => site.opcode === 0x41 && site.offset === offset)?.value ?? null;

const callTargetAt = (decoded: DecodedFunction, offset: number): number | null =>
  [...decoded.callSites].find(([, sites]) => sites.some((site) => site.offset === offset))?.[0] ?? null;

/** The task's vtable: the first constant both destructors store into `this`. */
const vtable = (decoded: DecodedFunction): number | null => decoded.constantSites[0]?.value ?? null;

function exportedFree(view: RoleProofView): number | null {
  const free = view.module.exports.filter((entry) => entry.name === "free" && entry.kind === 0);
  return free.length === 1 && signatureOf(view.module, free[0]!.index) === "i32=>" ? free[0]!.index : null;
}

/** Whether the streaming task's functions sit in one vtable and hand its own decoder to the open. */
function provesStreamTask(view: RoleProofView, located: Readonly<Record<Role, number>>): boolean {
  const decoded = (role: Role) => view.decoded.get(located[role])!;
  const task = vtable(decoded("streamDestructor"));
  const slots = task === null ? null : view.evidence.data.readBytes(task, 28);
  if (!slots) return false;
  const words = new DataView(slots.buffer, slots.byteOffset, slots.byteLength);
  return (Object.entries(STREAM_VTABLE) as [keyof typeof STREAM_VTABLE, number][]).every(([role, offset]) =>
    (view.evidence.tableRelations.get(located[role]) ?? []).includes(words.getUint32(offset, true)))
    && callTargetAt(decoded("streamDeletingDestructor"), STREAM_DELETE_DESTRUCTOR_CALL) === located.streamDestructor
    && constantAt(decoded("streamFactory"), STREAM_FACTORY_VTABLE) === task
    && constantAt(decoded("streamFactory"), STREAM_FACTORY_SIZE) === STREAM_TASK_SIZE
    && callTargetAt(decoded("streamFactory"), STREAM_FACTORY_QUEUE_CALL) !== null
    && constantAt(decoded("streamStart"), STREAM_START_DECODER) === STREAM_TASK_DECODER_OFFSET
    && callTargetAt(decoded("streamStart"), STREAM_START_OPEN_CALL) === located.open
    && constantAt(decoded("streamFill"), STREAM_FILL_DECODER) === STREAM_TASK_DECODER_OFFSET
    && callTargetAt(decoded("streamFill"), STREAM_FILL_OPEN_CALL) === located.open;
}

function prove(view: RoleProofView): Omit<SoundDecodeRepairBuild, "derivations"> | null {
  const roles = Object.fromEntries(
    (Object.keys(ROLE_SPECS) as Role[]).map((role) => [role, uniqueRole(view, role)]),
  ) as Record<Role, number | null>;
  if (Object.values(roles).some((index) => index === null)) return null;
  const located = roles as Record<Role, number>;
  const decoded = (role: Role) => view.decoded.get(located[role])!;
  const task = vtable(decoded("destructor"));
  const callbackSlots = view.evidence.tableRelations.get(located.indexCallback) ?? [];
  const slot = constantAt(decoded("open"), OPEN_CALLBACK_SLOT);
  const free = exportedFree(view);
  if (
    task === null
    || vtable(decoded("deletingDestructor")) !== task
    || !decoded("constructor").constantSites.some((site) => site.value === task)
    || callTargetAt(decoded("constructor"), CONSTRUCTOR_OPEN_CALL) !== located.open
    || slot === null
    || !callbackSlots.includes(slot)
    || constantAt(decoded("open"), OPEN_DECODER_SIZE) !== DECODER_SIZE
    || DECODER_INDEX_FRAMES_OFFSET + 4 > DECODER_SIZE
    || free === null
    || !provesStreamTask(view, located)
  ) return null;
  // These three are the open's only callers, so no other decoder is left unrepaired or shared.
  const openers = [...view.decoded.values()].filter((entry) => entry.callSites.has(located.open))
    .map((entry) => entry.functionIndex);
  const expected = [located.constructor, located.streamStart, located.streamFill];
  if (openers.length !== expected.length || !expected.every((index) => openers.includes(index))) return null;
  // The callback is the index's only owner: nothing else could free it twice.
  const owners = [...view.decoded.values()].filter((entry) =>
    entry.memorySites.some((site) => site.value === DECODER_INDEX_FRAMES_OFFSET));
  if (owners.length !== 1 || owners[0]!.functionIndex !== located.indexCallback) return null;
  const body = (role: Role) => sha256(functionBody(view.module, located[role]));
  return {
    proofSha256: SOUND_DECODE_REPAIR_PROOF_SHA256,
    constructorFunctionIndex: located.constructor,
    destructorFunctionIndex: located.destructor,
    deletingDestructorFunctionIndex: located.deletingDestructor,
    freeFunctionIndex: free,
    bodySha256: [body("constructor"), body("destructor"), body("deletingDestructor")],
    stream: {
      factoryFunctionIndex: located.streamFactory,
      startFunctionIndex: located.streamStart,
      fillFunctionIndex: located.streamFill,
      destructorFunctionIndex: located.streamDestructor,
      bodySha256: [body("streamFactory"), body("streamStart"), body("streamFill"), body("streamDestructor")],
    },
  };
}

/** Prove `input` and return the build with the module it produces, or null when it does not prove. */
export function deriveSoundDecodeRepairStage(
  input: Uint8Array,
): Readonly<{ build: SoundDecodeRepairBuild; output: Uint8Array }> | null {
  try {
    const evidence = wasmEvidence(input);
    if (!evidence) return null;
    const proved = prove(roleProofView(evidence));
    if (!proved) return null;
    const output = rewriteWithBuild(input, { ...proved, derivations: {} });
    return Object.freeze({
      build: Object.freeze({ ...proved, derivations: Object.freeze({ [evidence.inputSha256]: sha256(output) }) }),
      output,
    });
  } catch (error) {
    return refusedOrRethrow(error);
  }
}

/** Where a body's local declarations end and its instructions begin. */
function instructionsStart(body: Uint8Array): number {
  const cursor = { offset: 0 };
  for (let groups = readUleb(body, cursor); groups > 0; groups -= 1) {
    readUleb(body, cursor);
    cursor.offset += 1;
  }
  return cursor.offset;
}

const insertAt = (body: Uint8Array, offset: number, statement: Uint8Array): Uint8Array =>
  concat(body.subarray(0, offset), statement, body.subarray(offset));

const prepend = (body: Uint8Array, statement: Uint8Array): Uint8Array =>
  insertAt(body, instructionsStart(body), statement);

/**
 * The rewrite itself, against a build supplied rather than proved here. The
 * production caller supplies the isolated verifier's record, so the bodies it
 * names are checked again before anything is inserted.
 */
export function rewriteWithBuild(input: Uint8Array, build: SoundDecodeRepairBuild): Uint8Array {
  const evidence = wasmEvidence(input);
  if (!evidence) fail("invalid or unsupported input module");
  const module = evidence.moduleView();
  const { stream } = build;
  const targets = [build.constructorFunctionIndex, build.destructorFunctionIndex, build.deletingDestructorFunctionIndex,
    stream.factoryFunctionIndex, stream.startFunctionIndex, stream.fillFunctionIndex, stream.destructorFunctionIndex];
  const hashes = [...build.bodySha256, ...stream.bodySha256];
  targets.forEach((functionIndex, index) => {
    if (functionIndex < module.functionImportCount || sha256(functionBody(module, functionIndex)) !== hashes[index]) {
      fail(`function ${functionIndex} is not the certified body`);
    }
  });
  if (!module.exports.some((entry) => entry.name === "free" && entry.kind === 0 && entry.index === build.freeFunctionIndex)) {
    fail("free is not the certified export");
  }

  // Each statement leaves the operand stack as it found it, so it may also sit
  // between a call and the operands already pushed for it.
  const clear = (task: number, field: number) => concat(localGet(task), i32Const(0), i32Store(field));
  const release = (field: number) => concat(localGet(0), i32Load(field), call(build.freeFunctionIndex));
  const streamReopen = concat(release(STREAM_TASK_INDEX_FRAMES_OFFSET), clear(0, STREAM_TASK_INDEX_FRAMES_OFFSET));
  const bodies = [...module.bodies];
  const local = (functionIndex: number) => functionIndex - module.functionImportCount;
  const rewrite = (functionIndex: number, change: (body: Uint8Array) => Uint8Array) => {
    bodies[local(functionIndex)] = change(functionBody(module, functionIndex));
  };
  rewrite(build.constructorFunctionIndex, (body) => prepend(body, clear(0, DECODE_TASK_INDEX_FRAMES_OFFSET)));
  for (const functionIndex of [build.destructorFunctionIndex, build.deletingDestructorFunctionIndex]) {
    rewrite(functionIndex, (body) => prepend(body, release(DECODE_TASK_INDEX_FRAMES_OFFSET)));
  }
  rewrite(stream.factoryFunctionIndex, (body) => insertAt(body, STREAM_FACTORY_QUEUE_CALL,
    clear(STREAM_FACTORY_TASK_LOCAL, STREAM_TASK_INDEX_FRAMES_OFFSET)));
  rewrite(stream.startFunctionIndex, (body) => insertAt(body, STREAM_START_OPEN_CALL, streamReopen));
  rewrite(stream.fillFunctionIndex, (body) => insertAt(body, STREAM_FILL_OPEN_CALL, streamReopen));
  // The deleting destructor calls this one, so the index is freed once.
  rewrite(stream.destructorFunctionIndex, (body) => prepend(body, release(STREAM_TASK_INDEX_FRAMES_OFFSET)));
  const sections = splitSections(input);
  if (!sectionById(sections, 10)) fail("module has no code section");
  const output = concat(
    WASM_HEADER,
    ...sections.map((section): Section => (section.id === 10 ? { id: 10, body: encodeCode(bodies) } : section)).map(encodeSection),
  );
  if (!WebAssembly.validate(output)) fail("rewritten module failed validation");
  return output;
}
