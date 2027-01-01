import assert from "node:assert/strict";
import test from "node:test";
import { installGlTextureGuard } from "../../app/renderer/gl-texture-guard.js";

const TEXTURE0 = 0x84c0;
const TEXTURE_2D = 0x0de1;
const FRAMEBUFFER = 0x8d40;
const RGBA8 = 0x8058;
const DEPTH24_STENCIL8 = 0x88f0;
const INVALID_OPERATION = 0x0502;
const OUT_OF_MEMORY = 0x0505;

type Env = Required<NonNullable<Parameters<typeof installGlTextureGuard>[0]["imports"]["env"]>>;

/**
 * The three WebGL rules this defect depends on: errors stay until read, bind
 * and storage act on the active unit, and a draw fails when its shadow sampler
 * (unit 8) reads a colour texture. Checked against a real WebGL 2 context.
 */
function client() {
  const units = new Map<number, number>();
  const formats = new Map<number, number>();
  const outcomes: string[] = [];
  const listeners: Array<() => void> = [];
  let active = TEXTURE0;
  let pending = 0;
  let storageError = 0;
  const env: Env = {
    glActiveTexture: (unit) => { active = unit; },
    glBindTexture: (_target, texture) => { units.set(active, texture); },
    glBindFramebuffer: () => {},
    glTexStorage2D: (_target, _levels, format) => {
      if (storageError) pending ||= storageError;
      else formats.set(units.get(active) ?? 0, format);
    },
    glGetError: () => { const error = pending; pending = 0; return error; },
  };
  Object.assign(globalThis, {
    window: { gwDiagnostics: { glTexture: (outcome: string) => outcomes.push(outcome) } },
    addEventListener: (_name: string, listener: () => void) => listeners.push(listener),
  });
  installGlTextureGuard({ imports: { env }, log: () => {} });
  return {
    env,
    outcomes,
    onUnit: (unit: number) => units.get(TEXTURE0 + unit) ?? 0,
    formatOf: (texture: number) => formats.get(texture),
    leaveError: (error: number) => { pending = error; },
    failStorage: (error: number) => { storageError = error; },
    draw: () => {
      const shadow = units.get(TEXTURE0 + 8) ?? 0;
      if (shadow !== 0 && formats.get(shadow) !== DEPTH24_STENCIL8) pending ||= INVALID_OPERATION;
    },
    /** GlTex.cpp: whether the client keeps the texture it creates. */
    createTexture: (texture: number) => {
      env.glBindTexture(TEXTURE_2D, texture);
      env.glTexStorage2D(TEXTURE_2D, 1, RGBA8, 64, 64);
      return env.glGetError() === 0;
    },
    createDepth: (texture: number) => {
      env.glBindTexture(TEXTURE_2D, texture);
      env.glTexStorage2D(TEXTURE_2D, 1, DEPTH24_STENCIL8, 64, 64);
    },
  };
}

test("an error left by an earlier call does not cost the client a healthy texture", () => {
  const gl = client();
  gl.leaveError(INVALID_OPERATION);
  assert.equal(gl.createTexture(1), true);
  gl.leaveError(OUT_OF_MEMORY);
  assert.equal(gl.createTexture(2), true);
  assert.deepEqual(gl.outcomes, ["strayError", "strayOutOfMemory"]);
});

test("textures created after the scene depth switch do not break the draws that follow", () => {
  const gl = client();
  gl.createDepth(1);
  gl.env.glActiveTexture(TEXTURE0 + 8);
  gl.env.glBindTexture(TEXTURE_2D, 1);
  assert.equal(gl.createTexture(2), true);
  gl.draw();
  assert.equal(gl.env.glGetError(), 0);
  assert.equal(gl.onUnit(8), 1, "soft particles still read the scene depth");
  assert.equal(gl.formatOf(2), RGBA8, "the new texture got its storage");

  // The client believes texture 2 is on unit 8, so it updates it without a bind.
  gl.env.glActiveTexture(TEXTURE0 + 3);
  gl.env.glBindTexture(TEXTURE_2D, 4);
  gl.env.glActiveTexture(TEXTURE0 + 8);
  gl.env.glTexStorage2D(TEXTURE_2D, 1, RGBA8, 8, 8);
  assert.equal(gl.formatOf(1), DEPTH24_STENCIL8, "the update must not reach the depth texture");
  assert.equal(gl.onUnit(3), 4);
});

test("a depth texture created on the depth unit arrives there only after its render target is done", () => {
  const gl = client();
  gl.env.glActiveTexture(TEXTURE0 + 8);
  gl.createDepth(5);
  gl.env.glBindFramebuffer(FRAMEBUFFER, 1);
  assert.equal(gl.onUnit(8), 0, "reading the attached depth is a feedback loop");
  gl.env.glActiveTexture(TEXTURE0);
  gl.env.glBindTexture(TEXTURE_2D, 6);
  gl.env.glBindFramebuffer(FRAMEBUFFER, 0);
  assert.equal(gl.onUnit(8), 5);
  gl.env.glBindTexture(TEXTURE_2D, 7);
  assert.equal(gl.onUnit(0), 7, "the client's own unit is active again");
  assert.equal(gl.onUnit(8), 5);
});

test("a texture the GPU really refuses is still reported to the client, and recorded", () => {
  const gl = client();
  gl.failStorage(OUT_OF_MEMORY);
  assert.equal(gl.createTexture(1), false);
  gl.failStorage(INVALID_OPERATION);
  assert.equal(gl.createTexture(2), false);
  assert.deepEqual(gl.outcomes, ["storageOutOfMemory", "storageRejected"]);
});
