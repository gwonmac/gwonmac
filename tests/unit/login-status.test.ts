/** The login status must give its newest message sole dismissal authority. */
import assert from "node:assert/strict";
import test from "node:test";
import { createSavingStatus, installLoginStatus } from "../../app/renderer/login-status.js";

test("an older timer cannot hide a newer login status", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const element = { hidden: true, textContent: "" };
  const status = installLoginStatus(element as unknown as HTMLElement);

  try {
    status.show("Steam sign-in stopped", 12_000);
    context.mock.timers.tick(5_000);
    status.show("Automatic return stopped", 8_000);

    context.mock.timers.tick(7_000);
    assert.equal(element.hidden, false);
    assert.equal(element.textContent, "Automatic return stopped");

    context.mock.timers.tick(1_000);
    assert.equal(element.hidden, true);
  } finally {
    status.dispose();
    context.mock.timers.reset();
  }
});

test("disposing the owner clears its current status", () => {
  const element = { hidden: true, textContent: "" };
  const status = installLoginStatus(element as unknown as HTMLElement);

  status.show("Signing in");
  status.dispose();

  assert.equal(element.hidden, true);
});

test("failed saves are told once for both parts, and once when both work again", () => {
  const shown: string[] = [];
  const saving = createSavingStatus((text) => { shown.push(text); });
  saving("files", false);
  saving("files", true);
  saving("templates", true);
  saving("files", false);
  saving("templates", true);
  assert.equal(shown.length, 1);
  saving("templates", false);
  assert.deepEqual(shown, [
    "Guild Wars cannot save your newest settings and templates. Check the free space on your Mac. Saving is tried again every 30 seconds.",
    "Your newest settings and templates are saved again.",
  ]);
});
