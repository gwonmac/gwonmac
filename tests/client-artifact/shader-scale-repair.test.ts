/**
 * Qualification of the shader scale repair on retained clients. The client's
 * own translator runs on small Direct3D 9 pixel shaders, before and after.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  concat,
  encodeSection,
  sectionById,
  splitSections,
  uleb,
  vectorPayload,
  WASM_HEADER,
} from "../../app/main/core/wasm-binary.js";
import {
  deriveShaderScaleRepairStage,
  isShaderScaleRepairBuild,
  rewriteWithBuild,
} from "../../app/client/certification/shader-scale-repair.js";
import { wasmEvidence } from "../../app/client/certification/wasm-evidence.js";
import { encodeName, op } from "../../app/client/certification/wasm-emit.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const paths = [process.env.GW_CLIENT_WASM_PREVIOUS, process.env.GW_CLIENT_WASM]
  .filter((value): value is string => Boolean(value));

type Translate = (code: number, ...rest: number[]) => number;

const MUL = 5;
const END = 0xffff;
/** `r0.xyzw`, with a scale code (1 is `_x2`, 15 is `_d2`) and `_sat`. */
const destination = (scale: number, limit: boolean): number =>
  (0x800f0000 | (scale << 24) | (limit ? 1 << 20 : 0)) >>> 0;
const COLOUR_0 = 0x90e40000;
const COLOUR_1 = 0x90e40001;

/** The lines that write the colour when the client's own code translates `mul r0, v0, v1`. */
function translator(input: Uint8Array): (scale: number, limit: boolean) => string[] {
  const evidence = wasmEvidence(input)!;
  const module = evidence.moduleView();
  const shaderSource = WebAssembly.Module.imports(new WebAssembly.Module(Buffer.from(input)))
    .findIndex((entry) => entry.name === "glShaderSource");
  const translate = evidence.decodeFunctions([]).filter((entry) => entry.callSites.has(shaderSource)
    && module.types[module.functionTypeIndices[entry.functionIndex]!]!.params.length === 8);
  assert.equal(translate.length, 1);
  const sections = splitSections(input);
  const exported = vectorPayload(sectionById(sections, 7));
  const compiled = new WebAssembly.Module(Buffer.from(concat(WASM_HEADER, ...sections.map((section) =>
    encodeSection(section.id === 7 ? {
      id: 7,
      body: concat(uleb(exported.count + 1), exported.entries,
        encodeName("gwonmac_test_translate"), op(0), uleb(translate[0]!.functionIndex)),
    } : section)))));

  let source = "";
  const imports: Record<string, Record<string, unknown>> = {};
  for (const entry of WebAssembly.Module.imports(compiled)) {
    (imports[entry.module] ??= {})[entry.name] = entry.name === "glCreateShader" ? () => 1
      : entry.name !== "glShaderSource" ? () => 0
        : (_shader: number, _count: number, texts: number, lengths: number) => {
          const at = view().getUint32(texts, true);
          source = Buffer.from(memory.buffer, at, view().getUint32(lengths, true)).toString("latin1");
        };
  }
  const { exports } = new WebAssembly.Instance(compiled, imports as WebAssembly.Imports);
  const memory = exports.memory as WebAssembly.Memory;
  const view = () => new DataView(memory.buffer);
  (exports.emscripten_stack_init as () => void)();
  const code = (exports.malloc as (bytes: number) => number)(64);
  return (scale, limit) => {
    [0xffff0101, MUL, destination(scale, limit), COLOUR_0, COLOUR_1, END]
      .forEach((token, index) => view().setUint32(code + index * 4, token, true));
    (exports.gwonmac_test_translate as Translate)(code, 0, 0, 0, 0, 0, 0, 0);
    return source.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("fragColor.xyzw = "));
  };
}

for (const path of paths) {
  test(`shaders scale and limit their result as Direct3D 9 does: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const stage = deriveShaderScaleRepairStage(official);
    assert.ok(stage, "the retained client must prove the shader scale");
    const { build, output } = stage;
    assert.equal(isShaderScaleRepairBuild(build, sha256(official)), true);
    assert.equal(isShaderScaleRepairBuild(build, sha256(output)), false, "a record proves only its own input");
    assert.equal(sha256(rewriteWithBuild(official, build)), build.derivations[sha256(official)]);
    assert.equal(deriveShaderScaleRepairStage(output), null, "a repaired module is not repaired twice");

    const before = translator(official);
    const after = translator(output);
    const product = "((v_output0.xyzw) * (v_output1.xyzw)).xyzw";
    const plain = `fragColor.xyzw = ${product};`;
    const scaled = (factor: string) => `fragColor.xyzw = fragColor.xyzw * ${factor};`;
    const limited = "fragColor.xyzw = clamp((fragColor).xyzw, 0.0, 1.0);";
    for (const limit of [false, true]) {
      const unscaled = [limit ? `fragColor.xyzw = clamp(${product}, 0.0, 1.0);` : plain];
      assert.deepEqual(before(0, limit), unscaled);
      assert.deepEqual(after(0, limit), unscaled, "an unscaled result stays as it was");
      for (const [scale, factor] of [
        [1, "2.0"], [2, "4.0"], [3, "8.0"], [13, "1.0/8.0"], [14, "1.0/4.0"], [15, "1.0/2.0"],
      ] as const) {
        assert.deepEqual(before(scale, limit), [plain, scaled("2.0")]);
        assert.deepEqual(after(scale, limit), [plain, scaled(factor), ...limit ? [limited] : []], `scale ${scale}`);
      }
    }
  });

  test(`a client whose shader writer changed is refused: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const { build } = deriveShaderScaleRepairStage(official)!;
    const format = Buffer.from("%s%s = %s%s * 2.0;\0");
    const at = Buffer.from(official).indexOf(format);
    assert.ok(at > 0);
    const corrected = official.slice();
    corrected.set(Buffer.from("%s%s = %s%s * %s;\0\0"), at);
    assert.equal(deriveShaderScaleRepairStage(corrected), null, "ArenaNet corrected the format");
    assert.throws(() => rewriteWithBuild(corrected, build), /a line format is not unique/);
    assert.throws(
      () => rewriteWithBuild(official, { ...build, parserFunctionIndex: build.writerFunctionIndex }),
      /the parsed limit is not the certified code/,
    );
  });
}
