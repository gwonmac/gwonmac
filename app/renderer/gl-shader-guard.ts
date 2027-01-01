/**
 * Corrects two mistakes in the GLSL the official client writes from its
 * Direct3D 9 shaders (Engine/Gr/Gles3, GlShaderGenVertexGlsl.cpp and
 * GlShaderGlsl.cpp).
 *
 * 1. Direct3D 9 limits the two vertex colours to 0..1 before a pixel shader
 *    reads them. The client depends on that: its maps hold lights that remove
 *    light, so the sum for the second colour can be negative. GLSL has no such
 *    limit. A surface near such a light turns too dark or black, and one near
 *    strong lights too bright. The guard limits the colours at the end of the
 *    vertex shader.
 *
 * 2. Pixel shaders 1.1 may use a texture coordinate register (`t2`) as a
 *    temporary. The client then writes to an input it never declared, the
 *    shader does not compile, and the client draws the object in solid magenta.
 *    The guard declares the missing register.
 *
 * Text that does not look like the client's own generated shaders passes
 * through unchanged.
 */
type ShaderSourceTarget = {
  shaderSource(shader: WebGLShader, source: string): void;
};

const VERTEX = '#version 300 es // vertex shader\n';
const FRAGMENT = '#version 300 es // fragment shader\n';
const MAIN = 'void main () {\n';

const names = (source: string, pattern: RegExp) =>
  [...new Set([...source.matchAll(pattern)].map((match) => match[1]!))];

const correctShaderSource = (source: string): string => {
  const main = source.indexOf(MAIN);
  if (main < 0) return source;
  if (source.startsWith(VERTEX)) {
    const colours = names(source, /^out vec4 (v_output[01]);$/gm);
    const end = source.lastIndexOf('}');
    if (colours.length === 0 || end < main) return source;
    const limits = colours.map((name) => `    ${name} = clamp(${name}, 0.0, 1.0);\n`).join('');
    return source.slice(0, end) + limits + source.slice(end);
  }
  if (source.startsWith(FRAGMENT)) {
    const declared = new Set(names(source, /\bvec4 +(\w+)/g));
    // `r0` is the name the translator uses for a register nothing wrote yet.
    const missing = names(source.slice(main), /\b(v_texcoord\d|r0)\b/g)
      .filter((name) => !declared.has(name));
    const declarations = missing.map((name) => `vec4 ${name} = vec4(0.0);\n`).join('');
    return source.slice(0, main) + declarations + source.slice(main);
  }
  return source;
};

/** Only the official client compiles shaders in this page. */
export const installGlShaderGuard = (target: ShaderSourceTarget) => {
  const shaderSource = target.shaderSource;
  target.shaderSource = function (shader, source) {
    shaderSource.call(this, shader, correctShaderSource(source));
  };
};
