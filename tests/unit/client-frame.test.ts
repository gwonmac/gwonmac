/**
 * The client can suspend inside its own frame while it walks its draw list. These tests suspend
 * the real main-loop driver and check that no native HUD, Compass or map call lands in that gap, and
 * that the withheld change still arrives once the frame ends. What the client does when the list
 * is emptied in the gap: tests/client-artifact/native-frame-draw-list.test.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createNativeCompassRangesLayer } from "../../app/features/cartography/renderer/native-compass-ranges-layer.js";
import { createNativeCompassTerrainLayer } from "../../app/features/cartography/renderer/native-compass-terrain-layer.js";
import { createNativeMapGraphicsLayer } from "../../app/features/cartography/renderer/native-map-graphics-layer.js";
import { installClientExit, type ClientExitImports } from "../../app/renderer/client-exit.js";
import { nativeGraphicsCall } from "../../app/renderer/client-frame.js";
import { createNativeHudLayer } from "../../app/renderer/native-hud-layer.js";

const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });

/** Drives one main-loop run that stays suspended until it finishes, aborts or is the client's last. */
function suspendedFrame() {
  let resolve = () => {}, reject: (error: Error) => void = () => {}, aborted = false, started = false;
  const run = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  const mainLoop = () => undefined;
  const table = new WebAssembly.Table({ element: "anyfunc", initial: 1 });
  Object.defineProperty(table, "get", { value: () => mainLoop });
  const imports: ClientExitImports = { env: { emscripten_async_call: () => assert.fail("unexpected delegation") } };
  installClientExit({
    imports, instance: () => ({ exports: { EmscriptenExeThreadMainLoop: mainLoop, __indirect_function_table: table } }),
    onExit: () => undefined, onFailure: () => undefined, aborted: () => aborted, log: () => undefined,
    requestFrame: (callback) => { if (!started) { started = true; callback(0); } return 1; },
    promising: () => () => run,
  });
  const schedule = () => imports.env!.emscripten_async_call!(0, 0, -1);
  schedule();
  return {
    /** A running client schedules its next run before this one ends. */
    async finish() { schedule(); resolve(); await settle(); },
    /** The client's termination run schedules nothing. */
    async exit() { resolve(); await settle(); },
    /** An abort from a socket event or a timer, outside any run. */
    abortNow() { aborted = true; },
    async abort() { aborted = true; reject(new Error("aborted")); await settle(); },
  };
}

const canvas = () => ({ width: 64, height: 64, getContext: () => new Proxy({}, {
  get: (_target, name) => name === "measureText" ? () => ({ width: 20 })
    : name === "createLinearGradient" ? () => ({ addColorStop() {} })
    : name === "getImageData" ? (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) })
    : () => undefined,
  set: () => true,
}) });
const fakeDocument = () => ({ defaultView: new EventTarget(), createElement: canvas }) as unknown as Document;

function hud(calls: string[], document = fakeDocument(), labelResult = 1) {
  const memory = new WebAssembly.Memory({ initial: 80 });
  return createNativeHudLayer({ memory, malloc: () => 1024, free: () => undefined,
    gwonmac_hud_reset: () => { calls.push("reset"); },
    gwonmac_hud_atlas: () => { calls.push("atlas"); return 1; },
    gwonmac_hud_label: (region: number) => {
      const view = new DataView(memory.buffer, region);
      calls.push(`label ${view.getUint32(8, true)}: ${view.getUint32(20, true)}`); return labelResult;
    } }, document);
}

test("a HUD label withdrawn during a suspended client frame is withdrawn when the frame ends", async () => {
  const calls: string[] = [];
  const layer = hud(calls);
  await settle();
  layer.update("cooldowns", [{ parent: 43, child: 0, width: 64, height: 64, text: "15" }]);
  assert.deepEqual(calls.splice(0), ["atlas", "label 0: 2"]);

  const frame = suspendedFrame();
  layer.update("cooldowns", []);
  assert.deepEqual(calls, [], "no native call inside the client's frame");
  await frame.finish();
  assert.deepEqual(calls.splice(0), ["label 0: 0"], "the HUD is told once; its next update may never come");

  const last = suspendedFrame();
  layer.dispose();
  assert.deepEqual(calls, []);
  await last.finish();
  assert.deepEqual(calls, ["reset"]);
});

test("a native graphics call that did not wait answers busy inside a client frame", async () => {
  let calls = 0;
  const exports = { publish: () => { calls += 1; return 1; } };
  const publish = nativeGraphicsCall(exports, "publish");
  assert.equal(nativeGraphicsCall(exports, "missing"), null);
  const frame = suspendedFrame();
  assert.deepEqual([publish?.(1024, 8), calls], [2, 0]);
  await frame.finish();
  assert.deepEqual([publish?.(1024, 8), calls], [1, 1]);
});

test("map artwork changes only between client frames, and the next update publishes what was refused", async () => {
  const calls: string[] = [];
  const layer = createNativeMapGraphicsLayer({ memory: new WebAssembly.Memory({ initial: 4 }),
    malloc: () => 1024, free: () => undefined,
    gwonmac_mission_graphics_serial: new WebAssembly.Global({ value: "i32", mutable: true }, 1),
    gwonmac_mission_graphics_hide: () => { calls.push("hide"); },
    gwonmac_mission_graphics_publish: () => { calls.push("publish"); return 1; },
  }, fakeDocument(), ["mission"]);
  const atlas = canvas() as unknown as HTMLCanvasElement;
  const image = (version: string) => layer.update("mission", { area: 7, continent: 0, images: [{ canvas: atlas, version }],
    projection: { box: { left: 0, top: 0, width: 64, height: 64 }, clip: { kind: "rectangle" },
      transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } } });
  const quads = () => layer.updateQuads("mission", { area: 7, continent: 0, atlas: { canvas: atlas, version: "1" },
    quads: Float32Array.of(0, 0, 1, 1, 0, 0, 1, 1), version: "1" });

  const frame = suspendedFrame();
  image("1"); quads(); layer.hide("mission"); image("2");
  assert.deepEqual(calls, [], "no native call inside the client's frame");
  await frame.finish();
  assert.deepEqual(calls.splice(0), ["hide"], "the withdrawal arrives once");
  image("2"); quads();
  assert.deepEqual(calls, ["publish", "publish"]);
});

function compass(calls: string[]) {
  const memory = new WebAssembly.Memory({ initial: 300 });
  const global = (value = 0) => new WebAssembly.Global({ value: "f32", mutable: true }, value);
  const names = ["area", "serial", "updates", "uploads", "created", "destroyed", "size", "camera_x", "camera_y"];
  const exports = { memory, malloc: () => 1024, free: () => undefined,
    ...Object.fromEntries(["terrain", "ranges"].flatMap((layer) => [
      ...names.map((name) => [`gwonmac_compass_${layer}_${name}`, global()]),
      [`gwonmac_compass_${layer}_width`, global(245)], [`gwonmac_compass_${layer}_height`, global(245)],
      [`gwonmac_compass_${layer}_hide`, (): void => { calls.push(`${layer} hide`); }],
      [`gwonmac_compass_${layer}_publish`, (): number => { calls.push(`${layer} publish`); return 1; }],
    ])) };
  const terrain = createNativeCompassTerrainLayer(exports, fakeDocument());
  const ranges = createNativeCompassRangesLayer(exports, fakeDocument());
  return {
    hide() { terrain.hide(); ranges.update(null, 7); },
    show(version: string) {
      terrain.update({ area: 7, version, anchorX: 100, anchorY: 200, scaleX: 1, scaleY: 1, opacity: 40,
        style: { veilColor: "#081014", boundaryColor: "#F2A900", boundaryWidth: 1, boundaryCasingColor: "#FFFFFF" },
        terrain: { canvas: canvas() as unknown as HTMLCanvasElement, mapLeft: 0, mapTop: 0, mapUnitsPerPixel: 2 } });
      ranges.update({ canvas: canvas() as unknown as HTMLCanvasElement, version }, 7);
    },
  };
}

test("Compass artwork changes only between client frames, and an aborted client gets no more calls", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  try {
    const calls: string[] = [];
    const layers = compass(calls);
    layers.show("1");
    assert.deepEqual(calls.splice(0), ["terrain publish", "ranges publish"]);

    const frame = suspendedFrame();
    layers.hide(); layers.hide(); layers.show("2");
    assert.deepEqual(calls, [], "no native call inside the client's frame");
    await frame.finish();
    assert.deepEqual(calls.splice(0), ["terrain hide", "ranges hide"]);
    layers.show("2");
    assert.deepEqual(calls.splice(0), ["terrain publish", "ranges publish"], "the next update publishes");

    const last = suspendedFrame();
    layers.hide();
    await last.abort();
    assert.deepEqual(calls, []);
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous); else Reflect.deleteProperty(globalThis, "window");
  }
});

// Last: its client is over, so nothing native runs after it.
test("a client that exited or aborted gets no more graphics calls", async () => {
  const calls: string[] = [];
  const layer = hud(calls);
  await settle();
  const label = [{ parent: 43, child: 0, width: 64, height: 64, text: "15" }];
  const ends = {
    exited: (frame: ReturnType<typeof suspendedFrame>) => frame.exit(),
    "aborted between its runs": async (frame: ReturnType<typeof suspendedFrame>) => { await frame.finish(); calls.length = 0; frame.abortNow(); },
  };
  for (const [state, end] of Object.entries(ends)) {
    const frame = suspendedFrame();
    layer.update("cooldowns", label);
    await end(frame);
    assert.deepEqual(calls.splice(0), [], `${state}: what waited is dropped`);
    layer.update("cooldowns", []); layer.update("cooldowns", label);
    assert.deepEqual(calls.splice(0), [], `${state}: our timers go on, the client is not called`);
  }

  const document = fakeDocument(), due: (() => void)[] = [];
  Object.assign(document.defaultView!, { requestAnimationFrame: (callback: () => void) => due.push(callback) });
  const frame = suspendedFrame();
  const busy = hud(calls, document, 2);
  await frame.finish();
  busy.update("cooldowns", label);
  assert.equal(due.length, 1, "a busy label waits for the next frame");
  calls.length = 0; frame.abortNow(); due.splice(0)[0]!();
  assert.deepEqual([calls, due.length], [[], 0], "the retry ends with the client");
});
