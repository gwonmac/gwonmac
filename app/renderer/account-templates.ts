/**
 * Saves the game's templates to the account's library in the main process. Multiple Accounts
 * launches rebuild the game's template folder from that library, so a template is only safe once
 * it is in there. Owns the save itself, which window close and quit use, and the autosave that
 * runs shortly after the game changes a template file. Single Account has no such library; the
 * main process ignores the save.
 */
import { exportEntries, templateFilesystem } from './template-store.js';

export async function saveAccountTemplates(): Promise<void> {
  const fs = templateFilesystem();
  if (fs) await window.gwNative.profileTemplates.saveTemplates(exportEntries(fs));
}

/** Long enough to join the writes of one save in the game, short enough to beat a crash. */
const AUTOSAVE_DELAY_MS = 500;

/**
 * Returns the function to call after each template change. Saves run one at a time, and a change
 * during a save starts another one. A failed save is reported and tried again at the next change
 * or when the window closes.
 */
export function createTemplateAutosave(
  save: () => Promise<void>,
  failed: (error: unknown) => void,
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
    } catch (error) {
      failed(error);
    } finally {
      running = false;
    }
    if (changedAgain) {
      changedAgain = false;
      schedule();
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), AUTOSAVE_DELAY_MS);
  };
  return schedule;
}
