import assert from "node:assert/strict";
import test from "node:test";
import { installGlShaderGuard } from "../../app/renderer/gl-shader-guard.js";

/** What reaches WebGL for one shader the client hands over. */
function compiled(source: string): string {
  let received = "";
  const context = {
    shaderSource(_shader: WebGLShader, text: string) {
      assert.equal(this, context);
      received = text;
    },
  };
  installGlShaderGuard(context);
  context.shaderSource({}, source);
  return received;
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
