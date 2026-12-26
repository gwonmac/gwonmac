import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createAccountProfile,
  nodeAccountProfileCreationDependencies,
  type AccountProfileCreationDependencies,
} from "../../app/main/core/account-profile-creation.js";
import {
  addMultiProfile,
  createMultiWorkspace,
  loadMultiWorkspace,
  saveMultiWorkspace,
} from "../../app/main/core/multiple-accounts.js";
import { gamePaths, multiProfilePaths } from "../../app/main/core/paths.js";
import { parseProfileId } from "../../app/shared/multiple-accounts.js";

const PROFILE_ID = parseProfileId("2d31e565-9fc8-4dde-9fd4-9d644f8283ae");

const deterministicDependencies: AccountProfileCreationDependencies = {
  ...nodeAccountProfileCreationDependencies,
  addProfile: (workspace, request) => addMultiProfile(workspace, {
    ...request,
    id: PROFILE_ID,
  }),
};

async function absent(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "gw-account-create-"));
  const paths = gamePaths(root);
  const workspace = createMultiWorkspace();
  await saveMultiWorkspace(paths.multiWorkspace, workspace);
  const request = {
    name: "Main",
    builds: "shared" as const,
    templates: "shared" as const,
  };
  return { paths, request, root, workspace };
}

describe("Multiple Accounts profile creation", () => {
  it("refuses a profile folder that already exists", async () => {
    const rootCollision = await setup();
    const profileRoot = multiProfilePaths(rootCollision.paths, PROFILE_ID).root;
    await mkdir(profileRoot, { recursive: true });
    await writeFile(join(profileRoot, "recovered.txt"), "keep me");
    await assert.rejects(
      createAccountProfile(
        rootCollision.workspace,
        rootCollision.request,
        rootCollision.paths,
        deterministicDependencies,
      ),
      /refused existing Multiple Accounts data/u,
    );
    assert.equal(await readFile(join(profileRoot, "recovered.txt"), "utf8"), "keep me");

    const symlinkCollision = await setup();
    const symlinkRoot = multiProfilePaths(symlinkCollision.paths, PROFILE_ID).root;
    const recoveryRoot = join(symlinkCollision.root, "recovered-profile");
    await mkdir(join(symlinkCollision.paths.multiProfiles), { recursive: true });
    await mkdir(recoveryRoot);
    await writeFile(join(recoveryRoot, "kept.txt"), "symlink data");
    await symlink(recoveryRoot, symlinkRoot, "dir");
    await assert.rejects(
      createAccountProfile(
        symlinkCollision.workspace,
        symlinkCollision.request,
        symlinkCollision.paths,
        deterministicDependencies,
      ),
      /refused existing Multiple Accounts data/u,
    );
    assert.equal(await readFile(join(recoveryRoot, "kept.txt"), "utf8"), "symlink data");
  });

  it("treats a workspace rename followed by an error as committed", async () => {
    const test = await setup();
    const dependencies: AccountProfileCreationDependencies = {
      ...deterministicDependencies,
      saveWorkspace: async (path, workspace) => {
        await saveMultiWorkspace(path, workspace);
        throw new Error("directory fsync failed");
      },
    };

    const committed = await createAccountProfile(
      test.workspace,
      test.request,
      test.paths,
      dependencies,
    );

    assert.deepEqual(await loadMultiWorkspace(test.paths.multiWorkspace), committed);
    assert.equal(await absent(multiProfilePaths(test.paths, PROFILE_ID).root), false);
  });

  it("removes a later account root when its workspace write fails", async () => {
    const test = await setup();
    const existing = addMultiProfile(test.workspace, {
      id: "6038c349-435a-4483-933f-0a792563a370",
      name: "Existing",
      builds: "private",
      templates: "private",
    });
    await saveMultiWorkspace(test.paths.multiWorkspace, existing);
    const dependencies: AccountProfileCreationDependencies = {
      ...deterministicDependencies,
      saveWorkspace: async () => { throw new Error("workspace failed"); },
    };

    await assert.rejects(
      createAccountProfile(
        existing,
        test.request,
        test.paths,
        dependencies,
      ),
      /workspace failed/u,
    );
    assert.equal(
      await absent(multiProfilePaths(test.paths, PROFILE_ID).root),
      true,
    );
    assert.deepEqual(await loadMultiWorkspace(test.paths.multiWorkspace), existing);
  });

  it("preserves created resources when the workspace commit is ambiguous", async () => {
    const test = await setup();
    const dependencies: AccountProfileCreationDependencies = {
      ...deterministicDependencies,
      saveWorkspace: async () => { throw new Error("save failed"); },
      loadWorkspace: async () => { throw new Error("reload failed"); },
    };

    await assert.rejects(
      createAccountProfile(test.workspace, test.request, test.paths, dependencies),
      /commit is unclear; restart before retrying/u,
    );

    assert.equal(
      await absent(multiProfilePaths(test.paths, PROFILE_ID).root),
      false,
    );
  });

  it("keeps the primary failure when the cleanup fails too", async () => {
    const test = await setup();
    const primary = new Error("workspace failed");
    await assert.rejects(
      createAccountProfile(test.workspace, test.request, test.paths, {
        ...deterministicDependencies,
        saveWorkspace: async () => { throw primary; },
        remove: async () => { throw new Error("cleanup failed"); },
      }),
      (error) => error instanceof AggregateError && error.errors[0] === primary,
    );
  });
});
