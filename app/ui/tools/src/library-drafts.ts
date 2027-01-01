/**
 * This window's copy of the unsaved Build Library changes. Every change also goes to the
 * Feature's own store at once, so quitting, reloading, closing the window or a crash cannot lose
 * it. The library itself never holds a draft.
 */
import type { LibraryDraft, LibraryDraftChange } from "../../../shared/builds/drafts";
import type { Build } from "../../../shared/builds/library";

/** The part of a build that the player edits. */
export const authoredFields = (build: Build) => ({
  name: build.name,
  professions: build.professions,
  attributes: build.attributes,
  skills: build.skills,
  tags: build.tags,
  notes: build.notes,
});

export function createLibraryDrafts(store: (change: LibraryDraftChange) => Promise<void>) {
  const kept = new Map<string, LibraryDraft>();
  const send = (change: LibraryDraftChange) => {
    // The draft then lasts for this session, and the editor still marks it unsaved.
    store(change).catch((cause: unknown) => console.error("[tools] an unsaved change could not be kept", cause));
  };
  return Object.freeze({
    load(drafts: readonly LibraryDraft[]): void {
      for (const draft of drafts) kept.set(draft.id, draft);
    },
    keep(draft: LibraryDraft): void {
      kept.set(draft.id, draft);
      send(draft);
    },
    forget(id: string): void {
      if (kept.delete(id)) send({ id });
    },
    /** The saved build with its unsaved changes over it; null when there are none. */
    build(saved: Build): Build | null {
      const draft = kept.get(saved.id);
      return draft && "build" in draft ? { ...saved, ...authoredFields(draft.build) } : null;
    },
    teamNotes(id: string): string | null {
      const draft = kept.get(id);
      return draft && "notes" in draft ? draft.notes : null;
    },
  });
}
