/**
 * The Build Library's channels and its `window.gwNative.buildLibrary` namespace:
 * each account's saved library and its unsaved changes. Main answers them in ../main.ts.
 */
import type { BuildLibrary, BuildLibrarySaved } from "../../../shared/builds/library.js";
import type { LibraryDraftChange } from "../../../shared/builds/drafts.js";
import type { SavedLibrary } from "./link.js";
import { invoke, toolContract, type Invoke } from "../../../shared/ipc/channel-table.js";

const channels = {
  buildLibraryGet: invoke<[], SavedLibrary>("gw:buildLibrary:get"),
  buildLibrarySet: invoke<[value: BuildLibrary], BuildLibrarySaved>("gw:buildLibrary:set"),
  buildLibraryDraft: invoke<[change: LibraryDraftChange], void>("gw:buildLibrary:draft"),
} as const;

export interface BuildLibraryNativeApi {
  buildLibrary: {
    get: Invoke<typeof channels.buildLibraryGet>;
    set: Invoke<typeof channels.buildLibrarySet>;
    draft: Invoke<typeof channels.buildLibraryDraft>;
  };
}

export default toolContract(channels, (invoke): BuildLibraryNativeApi => ({
  buildLibrary: {
    get: () => invoke("buildLibraryGet"),
    set: (value) => invoke("buildLibrarySet", value),
    draft: (change) => invoke("buildLibraryDraft", change),
  },
}));
