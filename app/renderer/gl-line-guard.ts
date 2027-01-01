/**
 * Draws the outlines that the official client sends but WebGL cannot show
 * (Engine/Frame, FrModel.cpp): the boxes and grab handles around each part of
 * the screen while the player arranges the interface.
 *
 * Direct3D 9 can draw triangles as their edges only. The client uses that for
 * an outline: each side is a triangle whose last two corners are the same
 * point (0 1 1, 2 3 3, 4 5 5, 6 7 7). WebGL has no such mode, and a triangle
 * without an area covers no pixel, so only the yellow names stay visible. The
 * guard finds these corner lists when the client uploads them, and draws the
 * sides as lines.
 *
 * Every other draw passes through unchanged.
 */
const ELEMENT_ARRAY_BUFFER = 0x8893;
const ELEMENT_ARRAY_BUFFER_BINDING = 0x8895;
const LINES = 1;
const TRIANGLES = 4;
const UNSIGNED_SHORT = 0x1403;
const INDEX_BYTES = 2;
const SIDE_BYTES = 3 * INDEX_BYTES;
/** The corners of one outline, counted from its first corner. */
const OUTLINE = [0, 1, 1, 2, 3, 3, 4, 5, 5, 6, 7, 7];
const OUTLINE_BYTES = OUTLINE.length * INDEX_BYTES;

type LineTarget = Pick<
  WebGL2RenderingContext, 'bufferData' | 'bufferSubData' | 'drawElementsInstanced' | 'getParameter'
>;
type Upload = (...values: unknown[]) => void;

const isOutline = (corners: Uint16Array, at: number): boolean =>
  // Most corner lists fail here, so a large upload costs one comparison per corner.
  corners[at + 1] === corners[at + 2]
  && OUTLINE.every((corner, index) => corners[at + index] === corners[at]! + corner);

/** Only the official client draws through this context type with such corner lists. */
export const installGlLineGuard = (target: LineTarget) => {
  const { bufferData, bufferSubData, drawElementsInstanced } = target;
  /** For each buffer, the byte offsets where an outline starts. */
  const outlines = new WeakMap<WebGLBuffer, Set<number>>();
  let found = false;

  const note = (
    context: LineTarget, offset: number, data: unknown, start: unknown, length: unknown, replaced: boolean,
  ) => {
    const buffer = context.getParameter(ELEMENT_ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    if (!buffer) return;
    let starts = outlines.get(buffer);
    if (replaced) starts?.clear();
    if (!(data instanceof Uint8Array) || typeof start !== 'number' || typeof length !== 'number') return;
    for (const at of starts ?? []) {
      if (at + OUTLINE_BYTES > offset && at < offset + length) starts!.delete(at);
    }
    const from = data.byteOffset + start;
    if (from % INDEX_BYTES !== 0) return;
    const corners = new Uint16Array(data.buffer, from, Math.floor(length / INDEX_BYTES));
    for (let at = 0; at + OUTLINE.length <= corners.length; at += 1) {
      if (!isOutline(corners, at)) continue;
      if (!starts) outlines.set(buffer, starts = new Set());
      starts.add(offset + at * INDEX_BYTES);
      found = true;
      at += OUTLINE.length - 1;
    }
  };

  target.bufferData = function (this: LineTarget, ...values: unknown[]) {
    (bufferData as Upload).apply(this, values);
    if (values[0] === ELEMENT_ARRAY_BUFFER) note(this, 0, values[1], values[3], values[4], true);
  } as LineTarget['bufferData'];

  target.bufferSubData = function (this: LineTarget, ...values: unknown[]) {
    (bufferSubData as Upload).apply(this, values);
    if (values[0] === ELEMENT_ARRAY_BUFFER) note(this, values[1] as number, values[2], values[3], values[4], false);
  } as LineTarget['bufferSubData'];

  target.drawElementsInstanced = function (mode, count, type, offset, instances) {
    const end = offset + count * INDEX_BYTES;
    const isLines = () => {
      const starts = outlines.get(this.getParameter(ELEMENT_ARRAY_BUFFER_BINDING) as WebGLBuffer);
      for (let at = offset; at < end; at += OUTLINE_BYTES) if (!starts?.has(at)) return false;
      return true;
    };
    if (!found || mode !== TRIANGLES || type !== UNSIGNED_SHORT
      || count === 0 || count % OUTLINE.length !== 0 || !isLines()) {
      drawElementsInstanced.call(this, mode, count, type, offset, instances);
      return;
    }
    for (let side = offset; side < end; side += SIDE_BYTES) {
      drawElementsInstanced.call(this, LINES, 2, type, side, instances);
    }
  };
};
