/**
 * Corrects two mistakes in the official client's texture code that turn
 * textures black for the rest of the session (Engine/Gr/Gles3, GlTex.cpp and
 * GlDraw.cpp).
 *
 * 1. The client creates a texture with glTexStorage2D, reads glGetError, and on
 *    any error deletes the texture and keeps id 0 for good. GL errors are
 *    sticky, so that read also returns an error some earlier, unrelated call
 *    left behind. A healthy texture is then dropped, and WebGL samples the
 *    missing one as opaque black. The guard reads old errors away before
 *    storage, so the client only sees an error of its own request.
 *
 * 2. One source of such errors is the client itself. Unit 8 belongs to the
 *    scene depth that soft particles read through a shadow sampler, and a draw
 *    that switches it leaves unit 8 active. A texture the client creates or
 *    updates next is bound there too. WebGL rejects every draw that reads a
 *    colour texture through a shadow sampler, until the next switch. The guard
 *    puts such a texture on a spare unit, so unit 8 keeps the depth texture.
 *
 * The client skips a unit switch or bind it believes is in place. The guard
 * therefore keeps the client's view of unit 8 apart from the real one:
 * `onSpareUnit` says that what the client bound on unit 8 is really on the
 * spare unit, and selecting unit 8 again leads there.
 */
const GL_TEXTURE0 = 0x84c0;
const GL_FRAMEBUFFER = 0x8d40;
const GL_TEXTURE_2D = 0x0de1;
const GL_DEPTH24_STENCIL8 = 0x88f0;
const GL_OUT_OF_MEMORY = 0x0505;
const DEPTH_UNIT = GL_TEXTURE0 + 8;
// The client uses units 0 to 8. WebGL 2 guarantees at least 16.
const SPARE_UNIT = GL_TEXTURE0 + 9;
// A context holds a few error flags at most, so this bound is never the
// normal end of the loop.
const MAX_PENDING_ERRORS = 8;

type GlTextureGuardImports = {
  glActiveTexture?: (unit: number) => unknown;
  glBindTexture?: (target: number, texture: number) => unknown;
  glBindFramebuffer?: (target: number, framebuffer: number) => unknown;
  glTexStorage2D?: (
    target: number, levels: number, format: number, width: number, height: number,
  ) => unknown;
  glGetError?: () => number;
};

export const installGlTextureGuard = ({
  imports,
  log,
}: {
  imports: { env?: GlTextureGuardImports };
  log: (...values: unknown[]) => void;
}) => {
  const env = imports.env;
  const activeTexture = env?.glActiveTexture;
  const bindTexture = env?.glBindTexture;
  const bindFramebuffer = env?.glBindFramebuffer;
  const texStorage2D = env?.glTexStorage2D;
  const getError = env?.glGetError;
  // All or none: tracking units without seeing every change binds wrongly.
  if (!env || !activeTexture || !bindTexture || !bindFramebuffer || !texStorage2D || !getError) {
    log('[warn] GL texture guard unavailable: imports left unpatched');
    return;
  }

  const depthTextures = new Set<number>();
  /** The unit the client selected, and the one that is really active. */
  let clientUnit = GL_TEXTURE0;
  let realUnit = GL_TEXTURE0;
  let lastBound = 0;
  let onSpareUnit = false;
  /** A depth texture created on the spare unit, still attached to its render target. */
  let waitingDepth = 0;
  let storageUnchecked = false;

  const select = (unit: number) => {
    if (realUnit === unit) return;
    realUnit = unit;
    activeTexture(unit);
  };

  env.glActiveTexture = (unit) => {
    clientUnit = unit;
    select(unit === DEPTH_UNIT && onSpareUnit ? SPARE_UNIT : unit);
  };

  env.glBindTexture = (target, texture) => {
    lastBound = texture;
    if (clientUnit === DEPTH_UNIT) {
      waitingDepth = 0;
      onSpareUnit = texture !== 0 && !depthTextures.has(texture);
      select(onSpareUnit ? SPARE_UNIT : DEPTH_UNIT);
      if (onSpareUnit) window.gwDiagnostics?.glTexture('depthUnitKept');
    }
    return bindTexture(target, texture);
  };

  env.glTexStorage2D = (target, levels, format, width, height) => {
    for (let count = 0; count < MAX_PENDING_ERRORS; count += 1) {
      const error = getError();
      if (error === 0) break;
      window.gwDiagnostics?.glTexture(error === GL_OUT_OF_MEMORY ? 'strayOutOfMemory' : 'strayError');
    }
    const result = texStorage2D(target, levels, format, width, height);
    // The client reads the error of colour storage only.
    storageUnchecked = format !== GL_DEPTH24_STENCIL8;
    if (format === GL_DEPTH24_STENCIL8) {
      depthTextures.add(lastBound);
      if (clientUnit === DEPTH_UNIT) waitingDepth = lastBound;
    }
    return result;
  };

  // The client now believes the new depth texture is on unit 8 and will not
  // bind it again. Put it there once its own render target is finished:
  // reading a texture that is still being drawn to is another rejected draw.
  env.glBindFramebuffer = (target, framebuffer) => {
    const result = bindFramebuffer(target, framebuffer);
    if (waitingDepth !== 0 && target === GL_FRAMEBUFFER && framebuffer === 0) {
      select(DEPTH_UNIT);
      bindTexture(GL_TEXTURE_2D, waitingDepth);
      waitingDepth = 0;
      onSpareUnit = false;
      select(clientUnit);
    }
    return result;
  };

  env.glGetError = () => {
    const error = getError();
    if (storageUnchecked && error !== 0) {
      window.gwDiagnostics?.glTexture(
        error === GL_OUT_OF_MEMORY ? 'storageOutOfMemory' : 'storageRejected',
      );
    }
    storageUnchecked = false;
    return error;
  };

  addEventListener('gw:graphics-context-reset', () => {
    depthTextures.clear();
    clientUnit = realUnit = GL_TEXTURE0;
    lastBound = waitingDepth = 0;
    onSpareUnit = false;
    storageUnchecked = false;
  });
};
