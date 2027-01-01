/**
 * The game window's template channels: exporting the game's saved build
 * templates to a folder the player chooses, and the account's template library.
 */
import { logEvent } from "../diagnostics.js";
import { channel } from "../ipc-channel-registry.js";
import { one } from "../ipc-values.js";
import { parseTemplateEntries } from "../../shared/template-entries.js";
import { exportTemplates } from "../template-export.js";
import type { GameHandlers, GameIpcInput } from "./part.js";

export default ({ accounts, windows }: GameIpcInput) => ({
  channels: {
    templatesExport: channel(one(parseTemplateEntries), async (win, entries) => {
      const ownerId = windows.requireDiagnosticOwnerForWindow(win);
      const result = await exportTemplates(win, entries);
      if (result.status === "written") {
        logEvent({ k: "templates.exported", count: result.count }, ownerId);
      } else if (result.status === "failed") {
        logEvent({ k: "templates.exportFailed", code: result.errorCode }, ownerId);
      }
      return result;
    }),
    profileTemplatesLoad: channel(one(parseTemplateEntries), (win, folder) =>
      accounts.loadTemplates(win, folder)),
    profileTemplatesSave: channel(one(parseTemplateEntries), (win, entries) =>
      accounts.saveTemplates(win, entries)),
  } satisfies GameHandlers,
});
