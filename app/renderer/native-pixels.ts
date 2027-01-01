/**
 * Copies canvas pixels into client memory for a native texture. GrTex format 0 is the
 * packed ARGB control, so its byte order is BGRA. One step per pixel: a full layer holds
 * four million, and this runs inside a frame.
 */
export function copyPixelsToNative(pixels: Uint8ClampedArray, memory: WebAssembly.Memory, address: number): void {
  const input = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length / 4);
  const output = new Uint32Array(memory.buffer, address, input.length);
  for (let at = 0; at < input.length; at += 1) {
    const pixel = input[at]!;
    output[at] = (pixel & 0xff00ff00) | ((pixel & 0xff) << 16) | ((pixel >>> 16) & 0xff);
  }
}
