// The autosave that puts a game-made template into the account library before a crash can lose it.

import assert from "node:assert/strict";
import { test } from "node:test";

import { createTemplateAutosave } from "../../app/renderer/account-templates.js";

const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

test("saves once per burst, again for a change during a save, and after a failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const finish: ((error?: Error) => void)[] = [];
  const failures: unknown[] = [];
  const changed = createTemplateAutosave(
    () => new Promise<void>((resolve, reject) => {
      finish.push((error) => (error ? reject(error) : resolve()));
    }),
    (error) => failures.push(error),
  );

  changed();
  changed();
  t.mock.timers.tick(1_000);
  assert.equal(finish.length, 1);

  changed();
  t.mock.timers.tick(1_000);
  assert.equal(finish.length, 1, "a second save never overlaps the first");
  const error = new Error("disk full");
  finish[0]!(error);
  await settle();
  t.mock.timers.tick(1_000);
  assert.equal(finish.length, 2);
  assert.deepEqual(failures, [error]);
});
