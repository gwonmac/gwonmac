/**
 * The filesystem transaction that creates one Multiple Accounts profile.
 * The workspace document is the commit record; the profile folder published
 * before it is removed on a confirmed pre-commit failure.
 */
import { lstat, mkdir, rm } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { AccountProfileRequest } from "../../shared/accounts-contracts.js";
import type { MultiWorkspace } from "../../shared/multiple-accounts.js";
import {
  addMultiProfile,
  loadMultiWorkspace,
  saveMultiWorkspace,
} from "./multiple-accounts.js";
import { multiProfilePaths, type GamePaths } from "./paths.js";

export interface AccountProfileCreationDependencies {
  readonly addProfile: typeof addMultiProfile;
  readonly remove: (path: string) => Promise<void>;
  readonly saveWorkspace: typeof saveMultiWorkspace;
  readonly loadWorkspace: typeof loadMultiWorkspace;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export const nodeAccountProfileCreationDependencies: AccountProfileCreationDependencies = {
  addProfile: addMultiProfile,
  async remove(path) {
    await rm(path, { recursive: true, force: true });
  },
  saveWorkspace: saveMultiWorkspace,
  loadWorkspace: loadMultiWorkspace,
};

export class AmbiguousAccountCreationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AmbiguousAccountCreationError";
  }
}

/** Create one profile without ever replacing an unowned destination. */
export async function createAccountProfile(
  workspace: MultiWorkspace,
  request: AccountProfileRequest,
  paths: GamePaths,
  dependencies: AccountProfileCreationDependencies = nodeAccountProfileCreationDependencies,
): Promise<MultiWorkspace> {
  const next = dependencies.addProfile(workspace, request);
  const { root } = multiProfilePaths(paths, next.profiles.at(-1)!.id);
  if (await pathExists(root)) {
    throw new Error(`Account creation refused existing Multiple Accounts data at ${root}`);
  }

  await mkdir(paths.multiProfiles, { recursive: true });
  await mkdir(root);
  try {
    await dependencies.saveWorkspace(paths.multiWorkspace, next);
    return next;
  } catch (error) {
    // An unclear commit keeps the folder: deleting it could break a workspace
    // that was published before its directory fsync failed.
    let durable: MultiWorkspace | null;
    try {
      durable = await dependencies.loadWorkspace(paths.multiWorkspace);
    } catch (reloadError) {
      throw new AmbiguousAccountCreationError(
        "Account creation commit is unclear; restart before retrying",
        { cause: new AggregateError([error, reloadError]) },
      );
    }
    if (isDeepStrictEqual(durable, next)) return next;
    if (!isDeepStrictEqual(durable, workspace)) {
      throw new AmbiguousAccountCreationError(
        "Account creation commit is unclear; restart before retrying",
        { cause: error },
      );
    }
    try {
      await dependencies.remove(root);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, new Error(`Could not remove ${root}`, { cause: cleanupError })],
        "Account creation failed and its new folder could not be removed",
        { cause: cleanupError },
      );
    }
    throw error;
  }
}
