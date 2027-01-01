/**
 * The canonical Multiple Accounts template library and its three-way merge.
 *
 * Each shared window receives an in-memory baseline at launch. After each
 * template change and on close, its current projection is compared with that
 * baseline and the latest canonical library. Unrelated edits combine; a concurrent edit beats a stale deletion;
 * and two different edits to one path are both retained under stable conflict
 * names. The canonical library is the sole durable commit. Single Account data
 * never enters this owner except as an explicit setup snapshot.
 */
import type { AccountTemplateLibrary } from "../../shared/accounts-contracts.js";
import type { TemplateExportEntry } from "../../shared/template-contracts.js";
import { AppError } from "../../shared/errors.js";
import { parseTemplateEntries } from "../../shared/template-entries.js";
import {
  AtomicPublicationUnconfirmedError,
  writeAtomicJson,
} from "./atomic-file.js";
import { preserveCorruptDocument } from "./corrupt-document.js";
import { readJsonDocument } from "./json-document.js";

const DOCUMENT_MODE = 0o600;

function parseLibrary(value: unknown): AccountTemplateLibrary {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("bad_multi_workspace", "template library must be an object");
  }
  const source = value as Record<string, unknown>;
  if (
    source.formatVersion !== 1
    || !Number.isSafeInteger(source.revision)
    || (source.revision as number) < 0
  ) {
    throw new AppError("bad_multi_workspace", "template library format is invalid");
  }
  return {
    revision: source.revision as number,
    entries: parseTemplateEntries(source.entries),
  };
}

/**
 * The stored library; empty when there is none; null ("no library") when the file is damaged.
 *
 * A damaged file is copied aside and left in place until the next save replaces it. It is never
 * answered with an empty library, now or on the next start: a game window makes its template
 * folder match the library it gets, and that folder may hold the last good copy.
 */
export async function loadAccountTemplateLibrary(
  filePath: string,
): Promise<AccountTemplateLibrary | null> {
  return readJsonDocument<AccountTemplateLibrary | null>(filePath, {
    parse: parseLibrary,
    empty: { revision: 0, entries: [] },
    damaged: async ({ bytes }) => {
      await preserveCorruptDocument(filePath, bytes, DOCUMENT_MODE);
      return null;
    },
  });
}

export async function saveAccountTemplateLibrary(
  filePath: string,
  library: AccountTemplateLibrary,
): Promise<AccountTemplateLibrary> {
  const entries = parseTemplateEntries(library.entries);
  const value = { formatVersion: 1, revision: library.revision, entries };
  await writeAtomicJson(filePath, value, DOCUMENT_MODE);
  return { revision: value.revision, entries: value.entries };
}

const pathKey = (filePath: string) => filePath.normalize("NFC").toLowerCase();
/** The logical projection shape used to recognise an identical close retry. */
export function normaliseAccountTemplateProjection(
  entries: readonly TemplateExportEntry[],
): TemplateExportEntry[] {
  return [...entriesByPath(parseTemplateEntries(entries)).entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, entry]) => entry);
}

function sameProjection(
  left: readonly TemplateExportEntry[],
  right: readonly TemplateExportEntry[],
): boolean {
  const normalised = normaliseAccountTemplateProjection(right);
  return left.length === normalised.length
    && left.every((entry, index) => {
      const candidate = normalised[index];
      return candidate !== undefined
        && pathKey(candidate.path) === pathKey(entry.path)
        && candidate.contents === entry.contents;
    });
}

function conflictPath(path: string, occupied: ReadonlySet<string>): string {
  const suffix = " (conflict)";
  const extension = path.toLowerCase().endsWith(".txt") ? ".txt" : "";
  const cut = path.lastIndexOf("/");
  const directory = path.slice(0, cut + 1);
  const file = path.slice(cut + 1, extension ? -extension.length : undefined);
  for (let number = 1; number <= 99; number += 1) {
    const tag = `${suffix}${number === 1 ? "" : ` ${number}`}`;
    const maxStem = 259 - extension.length - tag.length;
    const candidate = `${directory}${file.slice(0, maxStem)}${tag}${extension}`;
    if (!occupied.has(pathKey(candidate))) return candidate;
  }
  throw new AppError("bad_multi_workspace", "too many template conflicts");
}

/**
 * Entries under the library's identity, which ignores letter case and Unicode form. The game's
 * folder does not ignore them: when two of its names are one identity with different contents,
 * the later one gets a conflict name, so neither is dropped.
 */
function entriesByPath(entries: readonly TemplateExportEntry[]): Map<string, TemplateExportEntry> {
  const occupied = new Set(entries.map((entry) => pathKey(entry.path)));
  const result = new Map<string, TemplateExportEntry>();
  for (const entry of entries) {
    const key = pathKey(entry.path);
    const held = result.get(key);
    if (held === undefined || held.contents === entry.contents) {
      result.set(key, entry);
      continue;
    }
    const path = conflictPath(entry.path, occupied);
    occupied.add(pathKey(path));
    result.set(pathKey(path), { path, contents: entry.contents });
  }
  return result;
}

/** Merge one profile projection against the checkpoint it was launched with. */
export function reconcileAccountTemplates(
  baseEntries: readonly TemplateExportEntry[],
  latestEntries: readonly TemplateExportEntry[],
  profileEntries: readonly TemplateExportEntry[],
): TemplateExportEntry[] {
  const base = entriesByPath(parseTemplateEntries(baseEntries));
  const latest = entriesByPath(parseTemplateEntries(latestEntries));
  const profile = entriesByPath(parseTemplateEntries(profileEntries));
  const result = new Map(latest);
  const paths = new Set([...base.keys(), ...profile.keys()]);
  for (const key of paths) {
    const before = base.get(key);
    const local = profile.get(key);
    const current = latest.get(key);
    if (local?.contents === before?.contents) continue;
    if (local === undefined) {
      if (current?.contents === before?.contents) result.delete(key);
      continue;
    }
    if (
      current === undefined
      || current.contents === before?.contents
      || current.contents === local.contents
    ) {
      result.set(key, local);
      continue;
    }
    const occupied = new Set(result.keys());
    const conflicted = conflictPath(local.path, occupied);
    result.set(pathKey(conflicted), { path: conflicted, contents: local.contents });
  }
  return [...result.values()]
    .sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * The library a launch gives the game's folder: the stored one, plus what the folder holds and no
 * save ever delivered (a crash, a forced quit, a failed save). Without this the launch would
 * delete those templates. `received` is what the folder last had in common with the library: an
 * entry that is unchanged since then and gone from the library was deleted by another account,
 * and stays deleted. Returns `library` itself when there is nothing to add.
 */
export function withUnsavedTemplates(
  library: AccountTemplateLibrary,
  received: readonly TemplateExportEntry[],
  folder: readonly TemplateExportEntry[],
): AccountTemplateLibrary {
  const identity = (entry: TemplateExportEntry) => JSON.stringify([pathKey(entry.path), entry.contents]);
  const delivered = new Set([...library.entries, ...received].map(identity));
  const unsaved = parseTemplateEntries(folder).filter((entry) => !delivered.has(identity(entry)));
  if (unsaved.length === 0) return library;
  return {
    revision: library.revision + 1,
    entries: reconcileAccountTemplates([], library.entries, unsaved),
  };
}

type TemplateSession = Readonly<{
  /** What this window last loaded or saved: the base its next save is compared with. */
  base: readonly TemplateExportEntry[];
  /** The last save replaced the library file, but the disk did not confirm it. */
  unconfirmed: boolean;
}>;

export interface AccountTemplateSessionPersistence {
  /** Null when the stored library is damaged; the next publication replaces it. */
  loadLatest(): Promise<AccountTemplateLibrary | null>;
  publish(library: AccountTemplateLibrary): Promise<AccountTemplateLibrary>;
}

/**
 * One merge base per concrete game window.
 *
 * A window saves shortly after each template change and again when it closes, so each save moves
 * the base to what the window then had. Entries another window added are in neither the base nor
 * the submission, so they stay; the window itself receives them at its next launch. A renderer
 * reload calls `begin` again after replacing its projection.
 */
export class AccountTemplateSessions<Owner extends object> {
  readonly #sessions = new WeakMap<Owner, TemplateSession>();

  begin(owner: Owner, library: AccountTemplateLibrary): void {
    this.#sessions.set(owner, {
      base: normaliseAccountTemplateProjection(library.entries),
      unconfirmed: false,
    });
  }

  forget(owner: Owner): void {
    this.#sessions.delete(owner);
  }

  async save(
    owner: Owner,
    entries: readonly TemplateExportEntry[],
    persistence: AccountTemplateSessionPersistence,
  ): Promise<void> {
    const session = this.#sessions.get(owner);
    if (!session) {
      throw new Error("Shared templates must load before they can be saved");
    }
    const submitted = normaliseAccountTemplateProjection(entries);
    const unchanged = sameProjection(session.base, submitted);
    if (unchanged && !session.unconfirmed) return;

    const latest = await persistence.loadLatest();
    let next: AccountTemplateLibrary;
    if (latest === null) {
      // With no readable library to merge into, this window's templates are all of it.
      next = { revision: 1, entries: submitted };
    } else if (unchanged) {
      // Publish the latest library again to confirm it, including what another window added since.
      next = latest;
    } else {
      next = {
        revision: latest.revision + 1,
        entries: reconcileAccountTemplates(session.base, latest.entries, submitted),
      };
    }
    try {
      await persistence.publish(next);
    } catch (error) {
      // After the rename the library already holds this save; before it, the base stays as it was
      // and the same changes are merged again.
      if (error instanceof AtomicPublicationUnconfirmedError) {
        this.#sessions.set(owner, { base: submitted, unconfirmed: true });
      }
      throw error;
    }
    this.#sessions.set(owner, { base: submitted, unconfirmed: false });
  }
}
