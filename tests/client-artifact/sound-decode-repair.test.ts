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
  readUleb,
  sectionById,
  splitSections,
  uleb,
  WASM_HEADER,
} from "../../app/main/core/wasm-binary.js";
import {
  DECODE_TASK_INDEX_FRAMES_OFFSET,
  deriveSoundDecodeRepairStage,
  isSoundDecodeRepairBuild,
  rewriteWithBuild,
  type SoundDecodeRepairBuild,
  STREAM_TASK_DECODER_OFFSET,
  STREAM_TASK_INDEX_FRAMES_OFFSET,
} from "../../app/client/certification/sound-decode-repair.js";
import { functionBody, wasmEvidence } from "../../app/client/certification/wasm-evidence.js";
import { call, encodeName, f32Const, i32Const, i32Load, i32Store, localGet } from "../../app/client/certification/wasm-emit.js";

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

type Playback = NonNullable<SoundDecodeRepairBuild["playback"]>;

/** The same module with some bodies replaced, and optionally some functions exported under a name. */
function withBodies(
  bytes: Uint8Array,
  replaced: ReadonlyMap<number, Uint8Array>,
  exported: Readonly<Record<string, number>> = {},
): Uint8Array {
  const sections = splitSections(bytes);
  const imports = wasmEvidence(bytes)!.moduleView().functionImportCount;
  const bodies = parseCode(sectionById(sections, 10));
  for (const [index, body] of replaced) bodies[index - imports] = body;
  const names = Object.entries(exported);
  return concat(WASM_HEADER, ...sections.map((section) => {
    if (section.id === 10) return encodeSection({ id: 10, body: encodeCode(bodies) });
    if (section.id !== 7) return encodeSection(section);
    const cursor = { offset: 0 };
    const count = readUleb(section.body, cursor);
    return encodeSection({ id: 7, body: concat(
      uleb(count + names.length),
      section.body.subarray(cursor.offset),
      ...names.map(([name, index]) => concat(encodeName(name), Uint8Array.of(0), uleb(index))),
    ) });
  }));
}

/**
 * The client's own sound load, its decode gate and its streaming position, on
 * a fresh heap: no decoder is free, and the volume is stubbed to 0. What the load calls
 * besides the gate (files, decode tasks, asserts) is stubbed, and the music
 * has played 1,000 samples.
 */
async function playbackOf(bytes: Uint8Array, { loadFunctionIndex, gateFunctionIndex, positionFunctionIndex }: Playback) {
  const evidence = wasmEvidence(bytes)!;
  const shape = evidence.moduleView();
  const decoded = new Map(evidence.decodeFunctions([]).map((entry) => [entry.functionIndex, entry]));
  const stubs = new Map<number, Uint8Array>([...decoded.get(loadFunctionIndex)!.callSites.keys()]
    .filter((callee) => callee !== gateFunctionIndex)
    .map((callee) => {
      const returns = shape.types[shape.functionTypeIndices[callee]!]!.results.length > 0;
      return [callee, returns ? Uint8Array.of(0, 0x41, 1, 0x0b) : Uint8Array.of(0, 0x0b)];
    }));
  for (const callee of decoded.get(gateFunctionIndex)!.callSites.keys()) {
    const [result] = shape.types[shape.functionTypeIndices[callee]!]!.results;
    if (result === 0x7d) stubs.set(callee, concat(Uint8Array.of(0), f32Const(0), Uint8Array.of(0x0b))); // the volume
  }
  const module = await WebAssembly.compile(Uint8Array.from(withBodies(bytes, stubs, {
    testLoad: loadFunctionIndex, testGate: gateFunctionIndex, testPosition: positionFunctionIndex,
  })));
  const view = () => new DataView((exports.memory as WebAssembly.Memory).buffer);
  const imports: Record<string, Record<string, unknown>> = {};
  for (const entry of WebAssembly.Module.imports(module)) {
    (imports[entry.module] ??= {})[entry.name] = entry.name === "alGetSourcei"
      ? (_source: number, _parameter: number, out: number) => view().setInt32(out, 1_000, true)
      : () => 0;
  }
  const exports = (await WebAssembly.instantiate(module, imports as WebAssembly.Imports)).exports;
  const block = (fields: Readonly<Record<number, number>>) => {
    const at = (exports.malloc as (size: number) => number)(160);
    new Uint8Array(view().buffer).fill(0, at, at + 160);
    for (const [offset, value] of Object.entries(fields)) view().setUint32(at + Number(offset), value, true);
    return at;
  };
  // A short, loaded but undecoded sound in the cache's list, with no player waiting for it.
  const neighbour = block({});
  const sound = block({ 0: neighbour, 4: neighbour, 28: 1, 52: 1, 56: 1, 80: 1 });
  view().setUint32(neighbour + 4, sound, true);
  const limit = [...decoded.get(gateFunctionIndex)!.callSites.keys()]
    .map((callee) => decoded.get(callee)!).find((entry) => entry.callSites.size === 0 && entry.memorySites.length === 1
      && entry.constantSites.length === 1)!.memorySites[0]!.value;
  return {
    load: () => (exports.testLoad as (sound: number) => void)(sound),
    mayDecode: () => (exports.testGate as (sound: number) => number)(sound) === 1,
    freeDecoders: (count: number) => view().setUint32(limit, count, true),
    stillPending: () => view().getUint32(sound + 52, true) !== 0 && view().getUint32(sound + 56, true) !== 0,
    /** Where the client believes stereo or mono music is, 500 bytes into its ring. */
    position: (format: number) => {
      const out = block({});
      const buffer = block({ 4: 1_000_000, 8: format, 16: 500 });
      (exports.testPosition as (device: number, source: number, out: number) => number)(
        0, block({ 4: 1_000_000, 8: 1, 12: 1, 16: buffer }), out);
      return view().getUint32(out, true);
    },
  };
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

  test(`a sound that may not decode yet waits for its turn instead of staying silent: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const { build, output } = deriveSoundDecodeRepairStage(official)!;
    assert.ok(build.playback, "the retained client must prove the playback functions");
    const before = await playbackOf(official, build.playback);
    before.load();
    assert.equal(before.stillPending(), false, "the official client gives the sound up");

    const after = await playbackOf(output, build.playback);
    assert.equal(after.mayDecode(), false, "no decoder is free");
    after.load();
    assert.equal(after.stillPending(), true);
    before.freeDecoders(1);
    after.freeDecoders(1);
    assert.equal(before.mayDecode(), false, "the official client refuses a muted sound");
    assert.equal(after.mayDecode(), true);
  });

  test(`the streaming position counts bytes: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const { build, output } = deriveSoundDecodeRepairStage(official)!;
    const before = await playbackOf(official, build.playback!);
    const after = await playbackOf(output, build.playback!);
    assert.equal(before.position(0x1103), 1_500, "the official client adds samples to bytes");
    for (const [format, position] of [[0x1100, 1_500], [0x1101, 2_500], [0x1102, 2_500], [0x1103, 4_500]] as const) {
      assert.equal(after.position(format), position, `format ${format.toString(16)}`);
    }
  });

  test(`a client with another decode gate keeps the seek index repair: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const { playback } = deriveSoundDecodeRepairStage(official)!.build;
    const gate = functionBody(wasmEvidence(official)!.moduleView(), playback!.gateFunctionIndex).slice();
    gate[gate.indexOf(0x43) + 1]! += 1; // another smallest volume
    const changed = withBodies(official, new Map([[playback!.gateFunctionIndex, gate]]));
    const stage = deriveSoundDecodeRepairStage(changed);
    assert.ok(stage);
    assert.equal(stage.build.playback, null);
    assert.equal(isSoundDecodeRepairBuild(stage.build, sha256(changed)), true);
  });
}
