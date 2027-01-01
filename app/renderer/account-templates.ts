/**
 * Saves the game's templates to the account's library in the main process. Multiple Accounts
 * launches rebuild the game's template folder from that library, so a template is only safe once
 * it is in there. Owns the save itself, which window close and quit use, and the autosave that
 * runs shortly after the game changes a template file. Single Account has no such library; the
 * main process ignores the save.
 */
import { exportEntries, templateFilesystem } from './template-store.js';

let folderReady = false;

/** The launch made the game's folder match the library; from here on the folder may be saved. */
export function accountTemplatesReady(): void {
  folderReady = true;
}

/** Saves nothing before `accountTemplatesReady`: a folder still being filled would replace the library. */
export async function saveAccountTemplates(): Promise<void> {
  if (!folderReady) return;
  const fs = templateFilesystem();
  if (fs) await window.gwNative.profileTemplates.saveTemplates(exportEntries(fs));
}

/** Long enough to join the writes of one save in the game, short enough to beat a crash. */
const AUTOSAVE_DELAY_MS = 500;
const AUTOSAVE_RETRY_MS = 30_000;

/**
 * Returns the function to call after each template change. Saves run one at a time, and a change
 * during a save starts another one. `saved` hears how each save ended: with the error, or without
 * one. A failed save is tried again after a while, at the next change, and when the window closes.
 */
export function createTemplateAutosave(
  save: () => Promise<void>,
  saved: (error?: unknown) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let changedAgain = false;
  const run = async () => {
    if (running) {
      changedAgain = true;
      return;
    }
    running = true;
    try {
      await save();
      saved();
    } catch (error) {
      saved(error);
      schedule(AUTOSAVE_RETRY_MS);
    } finally {
      running = false;
    }
    if (changedAgain) {
      changedAgain = false;
      schedule();
    }
  };
  const schedule = (delay = AUTOSAVE_DELAY_MS) => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), delay);
  };
  return () => schedule();
}
