import assert from "node:assert/strict";
import test from "node:test";
import { installGlShaderGuard } from "../../app/renderer/gl-shader-guard.js";

type Target = Parameters<typeof installGlShaderGuard>[0];

/** Records the text each shader and each linked program gets. */
function guardedContext() {
  const text = new Map<WebGLShader, string>();
  const attached = new Map<WebGLProgram, WebGLShader[]>();
  const linked = new Map<WebGLProgram, string[]>();
  const shadersOf = (program: WebGLProgram) => attached.get(program) ?? [];
  const context: Target = {
    FRAGMENT_SHADER: 0x8b30,
    createShader: () => ({}),
    compileShader: () => {},
    deleteShader: () => {},
    shaderSource(shader, source) {
      assert.equal(this, context);
      text.set(shader, source);
    },
    attachShader: (program, shader) => void attached.set(program, [...shadersOf(program), shader]),
    detachShader: (program, shader) =>
      void attached.set(program, shadersOf(program).filter((entry) => entry !== shader)),
    getAttachedShaders: shadersOf,
    linkProgram(program) {
      assert.equal(this, context);
      linked.set(program, shadersOf(program).map((shader) => text.get(shader)!));
    },
  };
  installGlShaderGuard(context);
  const shader = (source: string) => {
    const created = {};
    context.shaderSource(created, source);
    return created;
  };
  return { context, linked, shader, shadersOf, text };
}

/** What reaches WebGL for one shader the client hands over. */
function compiled(source: string): string {
  const { shader, text } = guardedContext();
  return text.get(shader(source))!;
}

test("the vertex colours end inside 0 to 1, as the pixel shaders expect", () => {
  const head = `#version 300 es // vertex shader
precision highp float;
out vec4 v_output0;
out vec4 v_output1;
out vec4 v_texcoord0;
out vec4 v_fog;

void main () {

    switch (int(grNumLights.y)) {
    default:
        r1.xyzw = ((r2.xyzw) * (grPointDiffuse0.xyzw) + (r1.xyzw)).xyzw;
    }
    v_output1.xyz = (r1.xyzw).xyz;
`;
  assert.equal(compiled(`${head}}\n`), `${head}    v_output0 = clamp(v_output0, 0.0, 1.0);
    v_output1 = clamp(v_output1, 0.0, 1.0);
}
`);
});

test("a texture coordinate register used as a temporary is declared", () => {
  const head = `#version 300 es // fragment shader
precision highp float;
in vec4 v_texcoord0;
out vec4 fragColor;
`;
  const body = `void main () {
    vec4 s0 = vec4(0.0);
    s0 = (texture(s_tex0, v_texcoord0.xy));
    v_texcoord2.w = ((grModelColor.wwww) * (grModelColor.wwww)).x;
    fragColor.w = ((s0.wwww) * (v_texcoord2.wwww)).x;
}
`;
  assert.equal(compiled(head + body), `${head}vec4 v_texcoord2 = vec4(0.0);\n${body}`);
});

test("shaders without either mistake, and text in another form, pass unchanged", () => {
  for (const source of [
    "#version 300 es // vertex shader\nout vec4 v_texcoord0;\nvoid main () {\n}\n",
    "#version 300 es // fragment shader\nin vec4 v_texcoord0;\nvoid main () {\n    vec4 r0 = vec4(0.0);\n    r0 = v_texcoord0;\n}\n",
    "#version 300 es\nout vec4 v_output0;\nvoid main() { v_output0 = vec4(2.0); }\n",
  ]) assert.equal(compiled(source), source);
});

/** The fragment text that two shaders end up with in one program. */
function linkedFragment(vertex: string, fragment: string): string {
  const { context, linked, shader } = guardedContext();
  const program = {};
  for (const source of [vertex, fragment]) context.attachShader(program, shader(source));
  context.linkProgram(program);
  return linked.get(program)![1]!;
}

const FLAT = (coordinate: number) => `    v_texcoord${coordinate}.xy = (a_texcoord0).xy;\n`;
const DIRECTION = (coordinate: number) => `    v_texcoord${coordinate}.xyz = (r2).xyz;\n`;
const vertexShader = (...coordinates: string[]) =>
  `#version 300 es // vertex shader\nvoid main () {\n${coordinates.join("")}}\n`;
const fragmentShader = (stages: string[], ...lines: string[]) => `#version 300 es // fragment shader
${stages.map((kind, stage) => `uniform sampler${kind} s_tex${stage};\n`).join("")}
in vec4 v_texcoord0;
in vec4 v_texcoord1;
in vec4 v_texcoord2;
void main () {
    vec4 r1 = vec4(0.0);
    vec4 r2 = vec4(0.0);
    vec4 r3 = vec4(0.0);
${lines.map((line) => `    ${line}\n`).join("")}}
`;

test("armour whose stages and coordinates have different numbers keeps its own picture", () => {
  assert.equal(
    linkedFragment(vertexShader(FLAT(0), DIRECTION(1)), fragmentShader(
      ["2D", "Cube"],
      "fragColor.xyzw = (texture(s_tex0, v_texcoord1.xy)).xyzw;",
      "r1.xyzw = (texture(s_tex1, v_texcoord0.xyz)).xyzw;",
    )),
    fragmentShader(
      ["Cube", "2D"],
      "fragColor.xyzw = (texture(s_tex0, v_texcoord1.xyz)).xyzw;",
      "r1.xyzw = (texture(s_tex1, v_texcoord0.xy)).xyzw;",
    ),
  );
});

test("a computed place is a direction when it is a bent direction, not a dot product", () => {
  const computed = [
    "fragColor.xyzw = (texture(s_tex0, v_texcoord1.xy)).xyzw;",
    "r3.xyz = (v_texcoord2.xyzw).xyz;",
    "r1.xyz = (v_texcoord2.xyzw).xyz;",
    "r1.xy = (vec4(dot(r1.xyz, r3.xyz))).xy;",
    "r3.yz = ((fragColor.xyzw) * (c_0000.xyzw) + (r3.xyzw)).yz;",
    "// phase",
  ];
  const vertex = vertexShader(FLAT(0), FLAT(1), DIRECTION(2));
  assert.equal(
    linkedFragment(vertex, fragmentShader(
      ["2D", "Cube", "2D"],
      ...computed,
      "r1.xyzw = (texture(s_tex1, r1.xyz)).xyzw;",
      "r2.xyzw = (texture(s_tex2, r3.xy)).xyzw;",
    )),
    fragmentShader(
      ["2D", "2D", "Cube"],
      ...computed,
      "r1.xyzw = (texture(s_tex1, r1.xy)).xyzw;",
      "r2.xyzw = (texture(s_tex2, r3.xyz)).xyzw;",
    ),
  );
});

test("a shared shader is corrected only for the program that reads a cube map", () => {
  const fragment = (kind: string, parts: string) =>
    fragmentShader([kind], `r1 = (texture(s_tex0, v_texcoord0.${parts}));`);
  const { context, linked, shader, shadersOf } = guardedContext();
  const shared = shader(fragment("2D", "xy"));
  for (const [vertex, expected] of [
    [vertexShader(DIRECTION(0)), fragment("Cube", "xyz")],
    [vertexShader(FLAT(0)), fragment("2D", "xy")],
  ] as const) {
    const program = {};
    const shaders = [shader(vertex), shared];
    shaders.forEach((entry) => context.attachShader(program, entry));
    context.linkProgram(program);
    assert.deepEqual(linked.get(program), [vertex, expected]);
    assert.deepEqual(shadersOf(program), shaders, "the client finds the shaders it attached");
  }
});
