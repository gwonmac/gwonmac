// The question before a window leaves without its newest game files. Electron's dialog and the
// renderer command are the two outside answers; the loader below supplies them.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import type { BrowserWindow } from "electron";

const answers = { saves: [] as string[], choices: [] as number[], asked: [] as string[][] };
(globalThis as { __unsaved?: typeof answers }).__unsaved = answers;
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, next) {
  const source = specifier === "electron"
    ? "export const dialog = { async showMessageBox(_win, { buttons }) { globalThis.__unsaved.asked.push(buttons); return { response: globalThis.__unsaved.choices.shift() }; } };"
    : specifier.endsWith("/renderer-commands.js")
      ? "export const sendRendererCommand = async () => globalThis.__unsaved.saves.shift();"
      : null;
  return source ? { url: "data:text/javascript," + encodeURIComponent(source), format: "module", shortCircuit: true } : next(specifier, context);
}`)}`);
const { saveGameFilesOrAsk } = await import("../../app/main/unsaved-game-files.js");

const win = (crashed = false) => ({
  isDestroyed: () => false,
  webContents: { isCrashed: () => crashed, isLoadingMainFrame: () => false },
}) as unknown as BrowserWindow;

for (const { name, saves, choices, crashed, leave, asked } of [
  { name: "a finished save asks nothing", saves: ["completed"], choices: [], leave: true, asked: 0 },
  { name: "Retry saves again", saves: ["failed", "completed"], choices: [0], leave: true, asked: 1 },
  { name: "Quit Without Saving leaves", saves: ["timed-out"], choices: [1], leave: true, asked: 1 },
  { name: "Cancel stays", saves: ["failed"], choices: [2], leave: false, asked: 1 },
  { name: "a crashed page cannot save, so there is no question", saves: ["failed"], choices: [], crashed: true, leave: true, asked: 0 },
]) {
  test(name, async () => {
    Object.assign(answers, { saves: [...saves], choices: [...choices], asked: [] });
    assert.equal((await saveGameFilesOrAsk(win(crashed), "quit")).leave, leave);
    assert.deepEqual(answers.asked, Array(asked).fill(["Retry", "Quit Without Saving", "Cancel"]));
  });
}
