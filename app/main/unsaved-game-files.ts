/**
 * Leaving a game window without losing its newest game files: settings, templates, screenshots
 * and chat logs that Guild Wars wrote. Closing one window, reloading it and quitting the app all
 * save first, and when a save does not finish, the player decides here.
 */
import { dialog, type BrowserWindow } from "electron";
import type { RendererCommandOutcome } from "../shared/contracts.js";
import { errorCode } from "../shared/errors.js";
import { sendRendererCommand } from "./renderer-commands.js";

const LEAVING = {
  close: {
    button: "Close Without Saving",
    detail: "Keep the account open and retry, or close it knowing that recent game files may be lost.",
  },
  reload: {
    button: "Reload Without Saving",
    detail: "Keep playing and retry, or reload knowing that recent game files may be lost.",
  },
  quit: {
    button: "Quit Without Saving",
    detail: "Keep the account open and retry, or quit knowing that recent game files may be lost.",
  },
} as const;

/**
 * Saves the window's game files. `leave` is false only when the player chose to stay; `outcome`
 * is the last save's. A window that is gone or whose page crashed cannot save any more, and one
 * whose page still loads has no game yet that could have written a file.
 */
export async function saveGameFilesOrAsk(
  win: BrowserWindow,
  leaving: keyof typeof LEAVING,
): Promise<Readonly<{ leave: boolean; outcome: RendererCommandOutcome }>> {
  if (!win.isDestroyed() && win.webContents.isLoadingMainFrame()) return { leave: true, outcome: "completed" };
  for (;;) {
    const outcome = await sendRendererCommand(win, { type: "filesystem.sync" });
    if (outcome === "completed" || win.isDestroyed() || win.webContents.isCrashed()) {
      return { leave: true, outcome };
    }
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: "warning",
        buttons: ["Retry", LEAVING[leaving].button, "Cancel"],
        defaultId: 2,
        cancelId: 2,
        noLink: true,
        message: "This account could not finish saving",
        detail: LEAVING[leaving].detail,
      });
      if (response !== 0) return { leave: response === 1, outcome };
    } catch (error) {
      console.error("unsaved game files could not be confirmed", errorCode(error));
      return { leave: false, outcome };
    }
  }
}
