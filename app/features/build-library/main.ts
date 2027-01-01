/**
 * The Build Library's main-process channels: each account's saved library and
 * the changes the player did not save yet.
 */
import { channel } from "../../main/ipc-channel-registry.js";
import { BuildLibraryCoordinator } from "./main/build-library-coordinator.js";
import { LibraryDraftsStore } from "./main/library-drafts-store.js";
import { nothing, one } from "../../main/ipc-values.js";
import { mainPart } from "../../main/tools-main-part.js";
import contract from "./shared/ipc.js";
import { parseLibraryDraftChange } from "../../shared/builds/drafts.js";
import { parseBuildLibrary } from "../../shared/builds/parse-library.js";

export default mainPart({
  feature: "buildLibrary",
  label: "build library",
  contract,
  create({ accounts, run }) {
    const libraries = new BuildLibraryCoordinator();
    const drafts = new LibraryDraftsStore();
    return {
      channels: {
        buildLibraryGet: channel(nothing, (win) => run(
          async () => {
            const path = accounts.buildLibraryPathFor(win);
            return { ...await libraries.get(win, path), drafts: await drafts.get(path) };
          },
        )),
        buildLibrarySet: channel(one(parseBuildLibrary), (win, library) => run(
          () => libraries.set(win, accounts.buildLibraryPathFor(win), library),
        )),
        buildLibraryDraft: channel(one(parseLibraryDraftChange), (win, change) => run(
          () => drafts.set(accounts.buildLibraryPathFor(win), change),
        )),
      },
    };
  },
});
