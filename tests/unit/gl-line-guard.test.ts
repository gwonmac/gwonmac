import assert from "node:assert/strict";
import test from "node:test";
import { installGlLineGuard } from "../../app/renderer/gl-line-guard.js";

const ELEMENT_ARRAY_BUFFER = 0x8893;
const TRIANGLES = 4;
const LINES = 1;
const UNSIGNED_SHORT = 0x1403;
// The corner list of one box as the official client stores it.
const BOX = [0, 1, 1, 2, 3, 3, 4, 5, 5, 6, 7, 7];

function client() {
  const draws: number[][] = [];
  const buffers = [{}, {}];
  let bound = buffers[0]!;
  const context = {
    bufferData() {}, bufferSubData() {},
    getParameter: () => bound,
    drawElementsInstanced: (...values: number[]) => { draws.push(values); },
  } as unknown as Parameters<typeof installGlLineGuard>[0];
  installGlLineGuard(context);
  return {
    draws,
    bind(index: number) { bound = buffers[index]!; },
    upload(offset: number, corners: number[]) {
      // The client passes its whole memory and a place in it.
      const memory = new Uint8Array(64 + corners.length * 2);
      new Uint16Array(memory.buffer, 64, corners.length).set(corners);
      (context.bufferSubData as (...values: unknown[]) => void)(
        ELEMENT_ARRAY_BUFFER, offset, memory, 64, corners.length * 2);
    },
    draw(count: number, offset: number) {
      context.drawElementsInstanced(TRIANGLES, count, UNSIGNED_SHORT, offset, 1);
      return draws.splice(0);
    },
  };
}

test("the boxes of the interface editor are drawn as lines, everything else as before", () => {
  const game = client();
  const mesh = [0, 1, 2, 2, 3, 0, 4, 5, 6, 6, 7, 4];
  const unchanged = (count: number, offset: number) => [[TRIANGLES, count, UNSIGNED_SHORT, offset, 1]];
  // A mesh, then two boxes in a row, the second with other corners of the same vertex buffer.
  game.upload(0, [...mesh, ...BOX, ...BOX.map((corner) => corner + 40)]);

  assert.deepEqual(game.draw(12, 24), [24, 30, 36, 42].map((side) => [LINES, 2, UNSIGNED_SHORT, side, 1]));
  assert.equal(game.draw(24, 24).length, 8, "the client joins neighbouring boxes into one draw");
  assert.deepEqual(game.draw(12, 0), unchanged(12, 0), "a mesh of the same size");
  assert.deepEqual(game.draw(24, 0), unchanged(24, 0), "a draw that is only partly a box");

  game.bind(1);
  assert.deepEqual(game.draw(12, 24), unchanged(12, 24), "the same place in another buffer");
  game.bind(0);
  game.upload(24, mesh);
  assert.deepEqual(game.draw(12, 24), unchanged(12, 24), "a place that now holds a mesh");
  assert.equal(game.draw(12, 48).length, 4, "the box behind it stays");
});
