/**
 * Qualification of the shader scale repair and of the shader guard's ground
 * reflection on retained clients. The client's own translator runs on small
 * Direct3D 9 pixel shaders.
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
import { installGlShaderGuard } from "../../app/renderer/gl-shader-guard.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const paths = [process.env.GW_CLIENT_WASM_PREVIOUS, process.env.GW_CLIENT_WASM]
  .filter((value): value is string => Boolean(value));

type Translate = (code: number, ...rest: number[]) => number;

const PIXEL_SHADER_1_1 = 0xffff0101;
const MUL = 5;
const END = 0xffff;
/** `r0.xyzw`, with a scale code (1 is `_x2`, 15 is `_d2`) and `_sat`. */
const destination = (scale: number, limit: boolean): number =>
  (0x800f0000 | (scale << 24) | (limit ? 1 << 20 : 0)) >>> 0;
const COLOUR_0 = 0x90e40000;
const COLOUR_1 = 0x90e40001;
/** The ground's reflection pass: `tex t0; mul r0, t0, v0`. */
const REFLECTION = [PIXEL_SHADER_1_1, 0x42, 0xb00f0000, MUL, 0x800f0000, 0xb0e40000, COLOUR_0, END];
/** Armour: `ps_1_4; texld r0, t1; texld r1, t0; mul r0, r0, r1`. Stage 0 is read with coordinate 1. */
const ARMOUR = [0xffff0104, 0x42, 0x800f0000, 0xb0e40001, 0x42, 0x800f0001, 0xb0e40000, MUL, 0x800f0000, 0x80e40000, 0x80e40001, END];
/** With high terrain quality: `tex t0; texm3x3pad t1; texm3x3pad t2; texm3x3vspec t3; mul r0, t3, v0`. */
const BENT_REFLECTION = [
  PIXEL_SHADER_1_1, 0x42, 0xb00f0000, 0x49, 0xb00f0001, 0xb4e40000, 0x49, 0xb00f0002, 0xb4e40000,
  0x4d, 0xb00f0003, 0xb4e40000, MUL, 0x800f0000, 0xb0e40003, COLOUR_0, END,
];

/** The GLSL the client's own code writes. A bit of `cubes` says that a stage holds a cube map. */
function shaderTranslator(input: Uint8Array): (tokens: readonly number[], cubes?: number) => string {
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
  const code = (exports.malloc as (bytes: number) => number)(128);
  return (tokens, cubes = 0) => {
    tokens.forEach((token, index) => view().setUint32(code + index * 4, token, true));
    (exports.gwonmac_test_translate as Translate)(code, 0, 0, 0, 0, 0, cubes, 0);
    return source;
  };
}

/** The lines that write the colour when the client's own code translates `mul r0, v0, v1`. */
function translator(input: Uint8Array): (scale: number, limit: boolean) => string[] {
  const translate = shaderTranslator(input);
  return (scale, limit) =>
    translate([PIXEL_SHADER_1_1, MUL, destination(scale, limit), COLOUR_0, COLOUR_1, END])
      .split("\n").map((line) => line.trim()).filter((line) => line.startsWith("fragColor.xyzw = "));
}

/** The fragment text that is linked when coordinate `direction` has three parts and the others two. */
function linked(fragment: string, direction: number): string {
  const text = new Map<WebGLShader, string>();
  let attached: WebGLShader[] = [];
  let result = "";
  const context: Parameters<typeof installGlShaderGuard>[0] = {
    FRAGMENT_SHADER: 0x8b30,
    createShader: () => ({}),
    compileShader: () => {},
    deleteShader: () => {},
    shaderSource: (shader, source) => void text.set(shader, source),
    attachShader: (_program, shader) => void attached.push(shader),
    detachShader: (_program, shader) => void (attached = attached.filter((entry) => entry !== shader)),
    getAttachedShaders: () => attached,
    linkProgram: () => void (result = text.get(attached.at(-1)!)!),
  };
  installGlShaderGuard(context);
  const coordinates = [0, 1].map((index) => `    v_texcoord${index}.${index === direction ? "xyz" : "xy"} = r0;\n`);
  for (const source of [`#version 300 es // vertex shader\nvoid main () {\n${coordinates.join("")}}\n`, fragment]) {
    const shader = {};
    context.shaderSource(shader, source);
    context.attachShader({}, shader);
  }
  context.linkProgram({});
  return result;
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

  test(`stages read the kind of texture that the client's own code knows: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const ground = Buffer.from(official);
    for (const tokens of [REFLECTION, BENT_REFLECTION]) {
      const code = Buffer.from(Uint32Array.from(tokens).buffer);
      assert.ok(ground.includes(code), "the client still draws the ground with this shader");
    }
    const translate = shaderTranslator(official);
    assert.notEqual(translate(REFLECTION), translate(REFLECTION, 1));
    assert.equal(linked(translate(REFLECTION), 0), translate(REFLECTION, 1));

    // The client passes the coordinate with the cube map's direction, not the stage.
    assert.notEqual(translate(ARMOUR, 0b10), translate(ARMOUR, 0b01));
    assert.equal(linked(translate(ARMOUR, 0b10), 1), translate(ARMOUR, 0b01));

    assert.equal(translate(BENT_REFLECTION).match(/#error/g)?.length, 3, "the client cannot translate texm3x3");
    const bent = linked(translate(BENT_REFLECTION), 0);
    assert.doesNotMatch(bent, /#error|v_texcoord3\.xyzw/);
    assert.match(bent, /^uniform samplerCube s_tex3;$/m);
    assert.match(bent, /^in vec4 v_texcoord3;$/m);
    assert.match(bent, /fragColor\.xyzw = \(\(s3\.xyzw\) \* \(v_output0\.xyzw\)\)\.xyzw;/);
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
