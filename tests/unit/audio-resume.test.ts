/** The game's sound starts again on input after the system suspended it. */
import assert from "node:assert/strict";
import test from "node:test";
import { installAudioResume } from "../../app/renderer/audio-resume.js";

test("a game audio context suspended after its start resumes on the next input", async () => {
  class FakeContext {
    state = "running";
    resumed = 0;
    async resume() { this.resumed += 1; this.state = "running"; }
  }
  const listeners: Record<string, () => void> = {};
  const page = {
    AudioContext: FakeContext as unknown as new () => AudioContext,
    addEventListener: (type: string, listener: () => void) => { listeners[type] = listener; },
  };
  const failures: unknown[] = [];
  installAudioResume({ window: page, onFailure: (error) => failures.push(error), log: () => {} });
  const game = new page.AudioContext() as unknown as FakeContext;

  listeners.keydown!();
  assert.equal(game.resumed, 0, "running audio is left alone");
  game.state = "suspended";
  listeners.keydown!();
  assert.equal(game.resumed, 1);
  game.state = "interrupted";
  listeners.pointerdown!();
  assert.equal(game.resumed, 2);
  game.state = "closed";
  listeners.pointerdown!();
  assert.equal(game.resumed, 2);

  const refused = new page.AudioContext() as unknown as FakeContext;
  const reason = new Error("no device");
  refused.state = "suspended";
  refused.resume = () => Promise.reject(reason);
  listeners.keydown!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(failures, [reason]);
});
