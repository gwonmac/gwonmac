/**
 * What the player changed in the Build Library and did not save yet: one draft per build or team.
 * Main keeps them beside the library (build-library/main/library-drafts-store.ts), because the library itself
 * holds only what the player saved.
 */
import type { Build } from "./library.js";
import { EMPTY_LIBRARY, parseBuildLibrary } from "./parse-library.js";

/** A build with its unsaved changes, or the notes typed for a team. `id` is the build's or team's. */
export type LibraryDraft =
  | Readonly<{ id: string; build: Build }>
  | Readonly<{ id: string; notes: string }>;

/** The newest draft for one id, or only the id when nothing is unsaved any more. */
export type LibraryDraftChange = LibraryDraft | Readonly<{ id: string }>;

export function parseLibraryDraftChange(value: unknown): LibraryDraftChange {
  const { id, build, notes } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || id === "") throw new TypeError("Invalid draft id");
  if (build !== undefined) {
    const [parsed] = parseBuildLibrary({ ...EMPTY_LIBRARY, builds: [build] }).builds;
    if (parsed?.id !== id) throw new TypeError("Invalid build draft");
    return { id, build: parsed };
  }
  if (notes === undefined) return { id };
  if (typeof notes !== "string") throw new TypeError("Invalid team notes draft");
  return { id, notes };
}
