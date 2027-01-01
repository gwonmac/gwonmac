// The autosave that puts a game-made template into the account library before a crash can lose it.

import assert from "node:assert/strict";
import { test } from "node:test";

import { accountTemplatesReady, createTemplateAutosave, saveAccountTemplates } from "../../app/renderer/account-templates.js";
import { SKILLS_DIR, fakeFilesystem } from "./template-filesystem-fixture.js";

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
    (error) => { if (error !== undefined) failures.push(error); },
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

  finish[1]!(error);
  await settle();
  t.mock.timers.tick(30_000);
  assert.equal(finish.length, 3, "a failed save is tried again without another change");
  finish[2]!();
  await settle();
  t.mock.timers.tick(60_000);
  assert.equal(finish.length, 3);
});

test("a window that closes while the folder is still being filled saves no templates", async (t) => {
  const saved: unknown[] = [];
  Object.assign(globalThis, {
    FS: fakeFilesystem({ [`${SKILLS_DIR}/Old.txt`]: "OQCiUyo8AkVwR4KMMGAAAEAA" }),
    window: { gwNative: { profileTemplates: { saveTemplates: async (entries: unknown) => { saved.push(entries); } } } },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "FS");
    Reflect.deleteProperty(globalThis, "window");
  });
  await saveAccountTemplates();
  assert.deepEqual(saved, []);
  accountTemplatesReady();
  await saveAccountTemplates();
  assert.deepEqual(saved, [[{ path: "Skills/Old.txt", contents: "OQCiUyo8AkVwR4KMMGAAAEAA" }]]);
});
