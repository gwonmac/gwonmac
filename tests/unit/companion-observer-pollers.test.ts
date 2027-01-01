import assert from "node:assert/strict";
import test from "node:test";
import * as readers from "../../app/renderer/companion-tools-observer-readers.js";
import { COMPANION_TOOLBOX_ABI, COMPANION_TOOLBOX_BYTES, COMPANION_PARTY_ABI, COMPANION_PARTY_BYTES } from "../../app/renderer/companion-snapshot.js";
import { observeCompanion } from "../../app/renderer/companion-observer.js";
import { createToolsSubstrates } from "../../app/renderer/tools-companion-substrates.js";
import { capabilityRecord } from "../../app/shared/enhancement-contracts.js";

test("frame pollers run on every observer frame without an observation change", () => {
  const previousRequest = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const scheduled: FrameRequestCallback[] = [];
  let cancelled = 0;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    scheduled.push(callback);
    return 7;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((handle: number) => {
    assert.equal(handle, 7);
    cancelled += 1;
  }) as typeof cancelAnimationFrame;

  try {
    let polls = 0;
    const stop = observeCompanion(
      {
        memory: new WebAssembly.Memory({ initial: 1 }),
        snapshotPointer: 0,
        toolboxPointer: 0,
        partyPointer: 0,
        snapshotReads: 0,
        rejectedSnapshots: 0,
        hertz: 0,
        lastRenderUs: 0,
        renderSamples: [],
      },
      [{ poll: () => { polls += 1; } }],
      null,
      null,
      false,
      false,
    );

    for (let frame = 0; frame < 3; frame += 1) {
      const callback = scheduled.shift();
      if (!callback) throw new Error("observer did not schedule its next frame");
      callback(frame * 16);
    }
    assert.equal(polls, 3);
    stop();
    assert.equal(cancelled, 1);
  } finally {
    globalThis.requestAnimationFrame = previousRequest;
    globalThis.cancelAnimationFrame = previousCancel;
  }
});

test("a disabled optional poller stops before touching its implementation", () => {
  const previousRequest = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const scheduled: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    scheduled.push(callback);
    return 9;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (() => undefined) as typeof cancelAnimationFrame;

  try {
    let enabled = true;
    let polls = 0;
    const stop = observeCompanion(
      {
        memory: new WebAssembly.Memory({ initial: 1 }),
        snapshotPointer: 0,
        toolboxPointer: 0,
        partyPointer: 0,
        snapshotReads: 0,
        rejectedSnapshots: 0,
        hertz: 0,
        lastRenderUs: 0,
        renderSamples: [],
      },
      [{ enabled: () => enabled, poll: () => { polls += 1; } }],
      null,
      null,
      false,
      false,
    );

    scheduled.shift()?.(0);
    enabled = false;
    scheduled.shift()?.(16);
    scheduled.shift()?.(32);
    assert.equal(polls, 1);
    stop();
  } finally {
    globalThis.requestAnimationFrame = previousRequest;
    globalThis.cancelAnimationFrame = previousCancel;
  }
});


test("Tools observation republishes an unchanged generation after policy withdrawal", () => {
  const previousRequest = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const scheduled: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = callback => { scheduled.push(callback); return 11; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    const memory = new WebAssembly.Memory({ initial: 1 });
    const view = new DataView(memory.buffer);
    view.setUint32(256, 0x58545747, true);
    view.setUint16(260, COMPANION_TOOLBOX_ABI, true);
    view.setUint16(262, COMPANION_TOOLBOX_BYTES, true);
    view.setUint32(264, 2, true);
    view.setUint32(512, 0x50545747, true);
    view.setUint32(516, (COMPANION_PARTY_BYTES << 16) | COMPANION_PARTY_ABI, true);
    view.setUint32(520, 2, true);
    const firstParty = readers.readChangedCompanionParty(memory.buffer, 512, null);
    assert.equal(firstParty.changed && firstParty.state.status, 'ready');
    let enabled = true;
    const observed: string[] = [];
    const stop = observeCompanion({ memory, snapshotPointer: 0, toolboxPointer: 256, partyPointer: 512,
      snapshotReads: 0, rejectedSnapshots: 0, hertz: 0, lastRenderUs: 0, renderSamples: [] }, [], null,
      { enabled: () => enabled, update: state => { observed.push(state.status); } }, false, false,
      null, null, null, readers);
    scheduled.shift()?.(0);
    enabled = false; scheduled.shift()?.(16);
    enabled = true; scheduled.shift()?.(32);
    assert.deepEqual(observed, ['ready', 'ready']);
    stop();
  } finally { globalThis.requestAnimationFrame = previousRequest; globalThis.cancelAnimationFrame = previousCancel; }
});

// The elite planner lost a character's learned skills for a whole session: the kernel had published the
// party before the play region named the new map, the map parts dropped it, and nothing brought it back.
test("a party dropped on a map change is read again although the kernel published nothing new", () => {
  const previousRequest = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const scheduled: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = callback => { scheduled.push(callback); return 12; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    const memory = new WebAssembly.Memory({ initial: 1 });
    const view = new DataView(memory.buffer);
    view.setUint32(256, 0x58545747, true);
    view.setUint16(260, COMPANION_TOOLBOX_ABI, true);
    view.setUint16(262, COMPANION_TOOLBOX_BYTES, true);
    view.setUint32(264, 2, true);
    view.setUint32(512, 0x50545747, true);
    view.setUint32(516, (COMPANION_PARTY_BYTES << 16) | COMPANION_PARTY_ABI, true);
    view.setUint32(520, 2, true);
    const { observation } = createToolsSubstrates(new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])), capabilityRecord(() => true), "none");
    observation.observePartyWhen(() => true);
    const region = { pointer: 0 };
    const { observer } = observation.prepared.activate({ core: { snapshot: region, toolbox: region, party: region } } as unknown as Parameters<typeof observation.prepared.activate>[0]);
    const stop = observeCompanion({ memory, snapshotPointer: 0, toolboxPointer: 256, partyPointer: 512,
      snapshotReads: 0, rejectedSnapshots: 0, hertz: 0, lastRenderUs: 0, renderSamples: [] }, [], null, observer.toolbox, false, false,
      null, null, null, readers);
    const frame = () => scheduled.shift()?.(0);
    const status = () => observation.party?.status ?? null;
    frame();
    assert.equal(status(), "ready");
    observation.rereadParty();
    assert.equal(status(), null, "the old character's party is never shown");
    frame(); frame();
    assert.equal(status(), "ready");
    stop();
  } finally { globalThis.requestAnimationFrame = previousRequest; globalThis.cancelAnimationFrame = previousCancel; }
});

test("a throwing poller is reported once and stays off while the others and the frames go on", () => {
  const previousRequest = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const previousError = console.error;
  const scheduled: FrameRequestCallback[] = [];
  const logged: unknown[][] = [];
  globalThis.requestAnimationFrame = callback => { scheduled.push(callback); return 13; };
  globalThis.cancelAnimationFrame = () => {};
  console.error = (...args: unknown[]) => { logged.push(args); };
  try {
    let broken = 0;
    let healthy = 0;
    const stop = observeCompanion({ memory: new WebAssembly.Memory({ initial: 1 }), snapshotPointer: 0, toolboxPointer: 0,
      partyPointer: 0, snapshotReads: 0, rejectedSnapshots: 0, hertz: 0, lastRenderUs: 0, renderSamples: [] },
    [{ poll: () => { broken += 1; throw new Error("private detail"); } }, { poll: () => { healthy += 1; } }],
    null, null, false, false);
    for (let frame = 0; frame < 3; frame += 1) {
      const callback = scheduled.shift();
      if (!callback) throw new Error("observer did not schedule its next frame");
      callback(frame * 16);
    }
    assert.equal(broken, 1);
    assert.equal(healthy, 3);
    assert.equal(logged.length, 1);
    assert.doesNotMatch(String(logged[0]), /private detail/);
    stop();
  } finally {
    globalThis.requestAnimationFrame = previousRequest;
    globalThis.cancelAnimationFrame = previousCancel;
    console.error = previousError;
  }
});
