/**
 * Corrects the GLSL the official client writes from its Direct3D 9 shaders
 * (Engine/Gr/Gles3, GlShaderGenVertexGlsl.cpp and GlShaderGlsl.cpp).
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
 * 3. Older pixel shaders do not say whether a stage holds a flat picture or a
 *    cube map of the surroundings. The client takes the answer from the texture
 *    coordinate with the stage's own number, but a shader may read a stage with
 *    another coordinate, and the client's own ground shaders give no answer at
 *    all. A stage declared with the wrong kind shows whatever was left bound
 *    there: white armour, strips of other tiles on ice, black or wrong objects.
 *    The vertex shader shows the kind: a coordinate with three parts is a
 *    direction into a cube map, one with two parts a place in a flat picture.
 *    Only the program has both shaders, so the guard corrects the kind there.
 *
 * 4. With high terrain quality, shiny ground (ice, jade) bends its reflection
 *    with a normal map (Engine/Map/Terrain, TrnTex.cpp). The client cannot
 *    translate the three instructions for it (`texm3x3`) and writes `#error`
 *    lines. The guard writes what they do in Direct3D 9.
 *
 * Text that does not look like the client's own generated shaders passes
 * through unchanged.
 */
type ShaderTarget = Pick<
  WebGL2RenderingContext,
  | 'attachShader' | 'compileShader' | 'createShader' | 'deleteShader' | 'detachShader'
  | 'FRAGMENT_SHADER' | 'getAttachedShaders' | 'linkProgram' | 'shaderSource'
>;

const VERTEX = '#version 300 es // vertex shader\n';
const FRAGMENT = '#version 300 es // fragment shader\n';
const MAIN = 'void main () {\n';

const FLAT_SAMPLER = 'uniform sampler2D s_tex0;';
const unknownInstruction = (name: string) => `    #error Not implemented GLSL function ${name}.\n`;
const BENT_REFLECTION = unknownInstruction('texm3x3pad').repeat(2) + unknownInstruction('texm3x3vspec');

const names = (source: string, pattern: RegExp) =>
  [...new Set([...source.matchAll(pattern)].map((match) => match[1]!))];

/** The coordinates and registers that hold a direction when a stage is read. */
const directions = (vertex: string, fragment: string): Set<string> => {
  const found = new Set(names(vertex, /^ +(v_texcoord\d)\.xyz = /gm));
  // Only after `phase` does an older shader read a stage at a place it computed before. What is
  // added to a direction bends it. A dot product or a colour read with a direction is no direction.
  const before = fragment.slice(0, Math.max(0, fragment.indexOf('// phase')));
  for (const [, register, value] of before.matchAll(/^ +(\w+)\.\w+ = (.+);$/gm)) {
    const parts = /^\((?:vec4\(dot|texture)\(/.test(value!) ? [] : value!.match(/\w+/g) ?? [];
    if (parts.some((name) => found.has(name))) found.add(register!);
    else found.delete(register!);
  }
  return found;
};

/** Gives each stage of a fragment shader the kind of texture that it is read as. */
const correctStageKinds = (vertex: string, fragment: string): string => {
  const phase = fragment.indexOf('// phase');
  const cubes = directions(vertex, fragment);
  const flat = names(vertex, /^ +(v_texcoord\d)\.xy = /gm);
  return [...fragment.matchAll(/texture\((s_tex\d), (\w+)\.xyz?\)/g)].reduce((text, { 0: read, 1: stage, 2: place, index }) => {
    const computed = !place!.startsWith('v_texcoord') && phase >= 0 && index > phase;
    if (!cubes.has(place!) && !flat.includes(place!) && !computed) return text;
    const cube = cubes.has(place!);
    return text
      .replace(new RegExp(`uniform sampler(?:2D|Cube) ${stage};`), `uniform sampler${cube ? 'Cube' : '2D'} ${stage};`)
      .replaceAll(read, `texture(${stage}, ${place}.${cube ? 'xyz' : 'xy'})`);
  }, fragment);
};

/**
 * Coordinates 1 to 3 hold the rows that turn the normal into world space, and
 * the direction to the eye in their fourth values. Stage 3 holds the cube map,
 * and its register then holds the colour.
 */
const bendReflection = (source: string) => source
  .replace(FLAT_SAMPLER, `${FLAT_SAMPLER}\nuniform samplerCube s_tex3;`)
  .replace('in vec4 v_texcoord0;\n', [0, 1, 2, 3].map((index) => `in vec4 v_texcoord${index};\n`).join(''))
  .replace(BENT_REFLECTION, `    vec3 bump = s0.xyz * 2.0 - 1.0;
    vec3 normal = vec3(dot(v_texcoord1.xyz, bump), dot(v_texcoord2.xyz, bump), dot(v_texcoord3.xyz, bump));
    vec3 eye = vec3(v_texcoord1.w, v_texcoord2.w, v_texcoord3.w);
    vec4 s3 = texture(s_tex3, 2.0 * dot(normal, eye) / dot(normal, normal) * normal - eye);
`)
  .replace('((v_texcoord3.xyzw) * (v_output0.xyzw))', '((s3.xyzw) * (v_output0.xyzw))');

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
    if (source.includes(BENT_REFLECTION)) return bendReflection(source);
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
export const installGlShaderGuard = (target: ShaderTarget) => {
  const { linkProgram, shaderSource } = target;
  const sources = new WeakMap<WebGLShader, string>();

  target.shaderSource = function (shader, source) {
    const corrected = correctShaderSource(source);
    sources.set(shader, corrected);
    shaderSource.call(this, shader, corrected);
  };

  target.linkProgram = function (program) {
    const shaders = this.getAttachedShaders(program) ?? [];
    const attached = (start: string) => shaders.find((shader) => sources.get(shader)?.startsWith(start));
    const vertex = attached(VERTEX);
    const fragment = attached(FRAGMENT);
    const source = fragment && sources.get(fragment)!;
    const corrected = vertex && source && correctStageKinds(sources.get(vertex)!, source);
    const replacement = corrected && corrected !== source && this.createShader(this.FRAGMENT_SHADER);
    if (!fragment || !replacement) {
      linkProgram.call(this, program);
      return;
    }
    // Other programs share the client's fragment shader, so this one gets its own.
    shaderSource.call(this, replacement, corrected);
    this.compileShader(replacement);
    this.detachShader(program, fragment);
    this.attachShader(program, replacement);
    linkProgram.call(this, program);
    // A linked program keeps its code. The client finds the shader it attached.
    this.detachShader(program, replacement);
    this.attachShader(program, fragment);
    this.deleteShader(replacement);
  };
};
