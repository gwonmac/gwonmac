/** Keeps the Build Library's unsaved changes in `build-drafts.json`, beside the library they belong to. */
import { dirname, join } from "node:path";
import { jsonDocument } from "../../../main/core/json-document.js";
import { parseLibraryDraftChange, type LibraryDraft, type LibraryDraftChange } from "../../../shared/builds/drafts.js";

type Document = Readonly<{ formatVersion: 1; drafts: readonly LibraryDraft[] }>;

const holdsDraft = (change: LibraryDraftChange): change is LibraryDraft => "build" in change || "notes" in change;

function parse(value: unknown): Document {
  const input = value as Document | null;
  if (input?.formatVersion !== 1 || !Array.isArray(input.drafts)) throw new TypeError("Invalid drafts");
  return { formatVersion: 1, drafts: input.drafts.map(parseLibraryDraftChange).filter(holdsDraft) };
}

const documents = jsonDocument<Document>({
  parse, empty: { formatVersion: 1, drafts: [] }, name: "unsaved build changes",
});
const pathBeside = (libraryPath: string) => join(dirname(libraryPath), "build-drafts.json");

export class LibraryDraftsStore {
  get(libraryPath: string): Promise<readonly LibraryDraft[]> {
    return documents.run(pathBeside(libraryPath), async ({ drafts }) => drafts);
  }

  set(libraryPath: string, change: LibraryDraftChange): Promise<void> {
    return documents.run(pathBeside(libraryPath), async ({ drafts }, save) => {
      const others = drafts.filter(({ id }) => id !== change.id);
      await save({ formatVersion: 1, drafts: holdsDraft(change) ? [...others, change] : others });
    });
  }
}
