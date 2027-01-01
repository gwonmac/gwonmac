/** Qualification of the sound decode repair on retained clients. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  concat,
  encodeCode,
  encodeSection,
  parseCode,
  sectionById,
  splitSections,
  WASM_HEADER,
} from "../../app/main/core/wasm-binary.js";
import {
  DECODE_TASK_INDEX_FRAMES_OFFSET,
  deriveSoundDecodeRepairStage,
  isSoundDecodeRepairBuild,
  rewriteWithBuild,
  STREAM_TASK_DECODER_OFFSET,
  STREAM_TASK_INDEX_FRAMES_OFFSET,
} from "../../app/client/certification/sound-decode-repair.js";
import { functionBody, wasmEvidence } from "../../app/client/certification/wasm-evidence.js";
import { call, i32Const, i32Load, i32Store, localGet } from "../../app/client/certification/wasm-emit.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const paths = [process.env.GW_CLIENT_WASM_PREVIOUS, process.env.GW_CLIENT_WASM]
  .filter((value): value is string => Boolean(value));

/** Ten silent MPEG-1 Layer III frames (128 kbit/s, 44.1 kHz) without an info tag. */
function silentMp3(): Uint8Array {
  const frameBytes = 417;
  const bytes = new Uint8Array(10 * frameBytes);
  for (let frame = 0; frame < 10; frame += 1) bytes.set([0xff, 0xfb, 0x90, 0x00], frame * frameBytes);
  return bytes;
}

/**
 * Runs the client's own looping fill on a bare streaming task, with every host
 * import stubbed, and returns how far the heap's next 1 MiB block moved.
 */
async function heapDriftAfterLoops(bytes: Uint8Array, fillFunctionIndex: number): Promise<number> {
  const evidence = wasmEvidence(bytes)!;
  const module = await WebAssembly.compile(Uint8Array.from(bytes));
  const imports: Record<string, Record<string, unknown>> = {};
  for (const entry of WebAssembly.Module.imports(module)) {
    assert.equal(entry.kind, "function");
    (imports[entry.module] ??= {})[entry.name] = () => 0;
  }
  const exports = (await WebAssembly.instantiate(module, imports as WebAssembly.Imports)).exports;
  const memory = exports.memory as WebAssembly.Memory;
  const malloc = exports.malloc as (size: number) => number;
  const free = exports.free as (pointer: number) => void;
  const fill = (exports.__indirect_function_table as WebAssembly.Table)
    .get(evidence.tableRelations.get(fillFunctionIndex)![0]!) as (task: number, out: number, size: number, done: number) => number;

  const mp3 = silentMp3();
  const source = malloc(mp3.byteLength);
  const outBytes = 10 * 1_152 * 4;
  const out = malloc(outBytes);
  const done = malloc(4);
  const task = malloc(52_248);
  new Uint8Array(memory.buffer).set(mp3, source);
  new Uint8Array(memory.buffer).fill(0, task, task + 52_248);
  const view = new DataView(memory.buffer);
  view.setUint16(task + 16, 16_400, true); // a looping sound
  view.setUint32(task + 52_236, source, true);
  view.setUint32(task + 52_240, mp3.byteLength, true);
  const nextBlock = () => { const block = malloc(1 << 20); free(block); return block; };
  const before = nextBlock();
  for (let loop = 0; loop < 200; loop += 1) assert.equal(fill(task, out, outBytes, done), 1);
  assert.notEqual(view.getUint32(task + STREAM_TASK_INDEX_FRAMES_OFFSET, true), 0, "the decoder holds a live index");
  return nextBlock() - before;
}

const startsWith = (body: Uint8Array, statement: Uint8Array, at = 1): boolean =>
  sha256(body.subarray(at, at + statement.byteLength)) === sha256(statement);

for (const path of paths) {
  test(`the sound decode repair proves and frees the seek index: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const stage = deriveSoundDecodeRepairStage(official);
    assert.ok(stage, "the retained client must prove the decode task");
    const { build, output } = stage;
    assert.equal(isSoundDecodeRepairBuild(build, sha256(official)), true);
    assert.equal(isSoundDecodeRepairBuild(build, sha256(output)), false, "a record proves only its own input");
    assert.equal(sha256(rewriteWithBuild(official, build)), build.derivations[sha256(official)]);

    const module = wasmEvidence(output)!.moduleView();
    const release = concat(localGet(0), i32Load(DECODE_TASK_INDEX_FRAMES_OFFSET), call(build.freeFunctionIndex));
    assert.ok(startsWith(functionBody(module, build.destructorFunctionIndex), release));
    assert.ok(startsWith(functionBody(module, build.deletingDestructorFunctionIndex), release));
    assert.ok(startsWith(
      functionBody(module, build.constructorFunctionIndex),
      concat(localGet(0), i32Const(0), i32Store(DECODE_TASK_INDEX_FRAMES_OFFSET)),
    ));
    assert.equal(deriveSoundDecodeRepairStage(output), null, "a repaired module is not repaired twice");
  });

  test(`a looping streamed sound reuses its seek index instead of leaking one per loop: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const { build, output } = deriveSoundDecodeRepairStage(official)!;
    const fill = build.stream.fillFunctionIndex;
    assert.ok(await heapDriftAfterLoops(official, fill) > 8 << 20, "the official client leaks a block per loop");
    assert.ok(await heapDriftAfterLoops(output, fill) < 1 << 20);

    const module = wasmEvidence(output)!.moduleView();
    const release = concat(localGet(0), i32Load(STREAM_TASK_INDEX_FRAMES_OFFSET), call(build.freeFunctionIndex));
    assert.ok(startsWith(functionBody(module, build.stream.destructorFunctionIndex), release, 3));
    const count = (functionIndex: number, statement: Uint8Array) =>
      Buffer.from(functionBody(module, functionIndex)).toString("hex").split(Buffer.from(statement).toString("hex")).length - 1;
    const clear = (task: number) => concat(localGet(task), i32Const(0), i32Store(STREAM_TASK_INDEX_FRAMES_OFFSET));
    for (const opener of [build.stream.startFunctionIndex, fill]) {
      assert.equal(count(opener, concat(release, clear(0))), 1, "freed before the open");
    }
    assert.equal(count(build.stream.factoryFunctionIndex, clear(7)), 1, "a new task starts without an index");
  });

  test(`a client whose streaming task moved its decoder is refused: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const build = deriveSoundDecodeRepairStage(official)!.build;
    const sections = splitSections(official);
    const imports = wasmEvidence(official)!.moduleView().functionImportCount;
    const bodies = parseCode(sectionById(sections, 10));
    const start = bodies[build.stream.startFunctionIndex - imports]!.slice();
    const at = start.findIndex((byte, index) => byte === 0x41 && start[index + 1] === 0xc8 && start[index + 2] === 0x00);
    assert.equal(STREAM_TASK_DECODER_OFFSET, 72);
    assert.ok(at > 0);
    start[at + 1] = 0xcc; // the decoder now sits at +76
    bodies[build.stream.startFunctionIndex - imports] = start;
    const moved = concat(
      WASM_HEADER,
      ...sections.map((section) => encodeSection(section.id === 10 ? { id: 10, body: encodeCode(bodies) } : section)),
    );
    assert.equal(deriveSoundDecodeRepairStage(moved), null);
  });

  test(`a client whose decode task moved its decoder is refused: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const build = deriveSoundDecodeRepairStage(official)!.build;
    const sections = splitSections(official);
    const imports = wasmEvidence(official)!.moduleView().functionImportCount;
    const bodies = parseCode(sectionById(sections, 10));
    const constructor = bodies[build.constructorFunctionIndex - imports]!.slice();
    // `local.get 0; i32.const 88; i32.add` before the open: the decoder now sits at +92.
    const at = constructor.findIndex((byte, index) =>
      byte === 0x20 && constructor[index + 1] === 0x00 && constructor[index + 2] === 0x41
      && constructor[index + 3] === 0xd8 && constructor[index + 4] === 0x00 && constructor[index + 5] === 0x6a);
    assert.ok(at > 0);
    constructor[at + 3] = 0xdc;
    bodies[build.constructorFunctionIndex - imports] = constructor;
    const moved = concat(
      WASM_HEADER,
      ...sections.map((section) => encodeSection(section.id === 10 ? { id: 10, body: encodeCode(bodies) } : section)),
    );
    assert.equal(deriveSoundDecodeRepairStage(moved), null);
    assert.throws(() => rewriteWithBuild(moved, build), /not the certified body/);
  });
}
