import assert from "node:assert/strict";
import test from "node:test";
import {
  installGameFilesystem,
  type EmscriptenModule,
} from "../../app/renderer/filesystem.js";

// The module is imported, not read and evaluated in a synthetic context. What
// it still reaches for ambiently is the Emscripten runtime's `FS`/`IDBFS`,
// which only exist once the glue has loaded, so the fixture supplies them on
// globalThis for the duration of the preRun it drives and takes them away
// again — no test may observe another's runtime.
type SyncCallback = (error?: unknown) => void;

function fixture(options: {
  mounted?: boolean;
  restoreError?: unknown;
  persistError?: unknown;
  syncNever?: boolean;
  templatesChanged?: () => void;
  savingFailed?: (failing: boolean) => void;
  save?: (callback: SyncCallback) => void;
} = {}) {
  const calls: string[] = [];
  const IDBFS = {
    queuePersist() { calls.push("autosave"); },
    syncfs(_mount: unknown, _populate: boolean, callback: SyncCallback) { options.save?.(callback); },
  };
  const failures: unknown[] = [];
  const fileSystem = {
    lookupPath(value: string) {
      calls.push(`lookup:${value}`);
      return {};
    },
    open(value: unknown) {
      calls.push(`open:${String(value)}`);
      return {};
    },
    close(stream: { path?: string; flags?: number }) {
      calls.push(`close:${stream.path}`);
    },
    rename(oldPath: string, newPath: string) {
      calls.push(`rename:${oldPath}:${newPath}`);
    },
    unlink(value: string) {
      calls.push(`unlink:${value}`);
    },
    mknod(value: string) {
      calls.push(`mknod:${value}`);
      return {};
    },
    analyzePath() {
      return { error: options.mounted ? 0 : 44 };
    },
    mkdir(value: string) {
      calls.push(`mkdir:${value}`);
    },
    mount(_type: unknown, mountOptions: { autoPersist: boolean }, value: string) {
      calls.push(`mount:${value}:${mountOptions.autoPersist}`);
    },
    syncfs(populate: boolean, callback: SyncCallback) {
      calls.push(`sync:${populate}`);
      if (options.syncNever) return;
      callback(populate ? options.restoreError : options.persistError);
    },
    mkdirTree(value: string) {
      calls.push(`mkdirTree:${value}`);
    },
    rmdir(value: string) {
      calls.push(`rmdir:${value}`);
    },
    symlink(oldPath: string, newPath: string) {
      calls.push(`symlink:${oldPath}:${newPath}`);
    },
    chdir(value: string) {
      calls.push(`chdir:${value}`);
    },
  };
  // Typed as the contract rather than inferred, because the fixture stands in
  // for the module Emscripten hands the renderer. That module arrives with no
  // preRun at all — installGameFilesystem is what puts one there — so a stand-in
  // that declares the property up front, holding undefined, is a shape the real
  // caller never passes and would hide an install that never assigned.
  const module: EmscriptenModule = {
    addRunDependency(value: string) {
      calls.push(`add:${value}`);
    },
    removeRunDependency(value: string) {
      calls.push(`remove:${value}`);
    },
  };
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  Object.assign(globalThis, { FS: fileSystem, IDBFS });
  if (options.syncNever) {
    Object.assign(globalThis, {
      setTimeout: (callback: () => void) => {
        callback();
        return 1;
      },
      clearTimeout: () => undefined,
    });
  }
  try {
    installGameFilesystem({
      module,
      ...(options.templatesChanged ? { templatesChanged: options.templatesChanged } : {}),
      ...(options.savingFailed ? { savingFailed: options.savingFailed } : {}),
      failed(error) {
        failures.push(error);
      },
      log() {
        calls.push("ready");
      },
    });
    // assert.ok is the assertion of the two that narrows, so the call below is
    // the one installGameFilesystem installed rather than an optional hook the
    // checker has to be told about.
    assert.ok(
      typeof module.preRun === "function",
      "installGameFilesystem must install a preRun hook",
    );
    module.preRun();
  } finally {
    Object.assign(globalThis, {
      setTimeout: realSetTimeout,
      clearTimeout: realClearTimeout,
    });
    Reflect.deleteProperty(globalThis, "FS");
    Reflect.deleteProperty(globalThis, "IDBFS");
  }
  return { calls, failures, fileSystem, IDBFS };
}

test("mounts, restores, prepares, and persists the game filesystem before main", () => {
  const result = fixture();
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.calls, [
    "add:gw-persistent-filesystem",
    "mkdir:app:",
    "mount:app::true",
    "sync:true",
    "mkdirTree:app:/Templates/Skills",
    "mkdirTree:app:/Templates/Equipment",
    "chdir:app:",
    "sync:false",
    "ready",
    "remove:gw-persistent-filesystem",
  ]);
});

test("reuses an existing mount while restoring every required invariant", () => {
  const result = fixture({ mounted: true });
  assert.deepEqual(result.failures, []);
  assert.equal(result.calls.some((call) => call.startsWith("mount:")), false);
  assert.equal(result.calls.some((call) => call.startsWith("mkdir:")), false);
  assert.ok(result.calls.includes("chdir:app:"));
  assert.ok(result.calls.includes("sync:false"));
});

test("normalizes Guild Wars desktop template paths at the filesystem boundary", () => {
  const result = fixture();
  result.calls.length = 0;
  result.fileSystem.lookupPath("\\Templates\\Skills\\Test.st");
  result.fileSystem.open("Templates\\Equipment\\Test.eq");
  result.fileSystem.rename(
    "Templates\\Skills\\Old.st",
    "Templates\\Skills\\New.st",
  );
  result.fileSystem.unlink("Templates\\Skills\\New.st");
  result.fileSystem.mknod("Templates\\Skills\\Created.st");
  result.fileSystem.mkdir("Templates\\Screenshots");
  result.fileSystem.mkdirTree("Templates\\Nested\\Path");
  result.fileSystem.rmdir("Templates\\Nested\\Path");
  result.fileSystem.symlink(
    "Templates\\Skills\\Created.st",
    "Templates\\Skills\\Linked.st",
  );
  assert.deepEqual(result.calls, [
    "lookup:Templates/Skills/Test.st",
    "open:Templates/Equipment/Test.eq",
    "rename:Templates/Skills/Old.st:Templates/Skills/New.st",
    "unlink:Templates/Skills/New.st",
    "mknod:Templates/Skills/Created.st",
    "mkdir:Templates/Screenshots",
    "mkdirTree:Templates/Nested/Path",
    "rmdir:Templates/Nested/Path",
    "symlink:Templates/Skills/Created.st:Templates/Skills/Linked.st",
  ]);
});

test("reports each finished template change, and nothing else", () => {
  let changes = 0;
  const { fileSystem } = fixture({ templatesChanged: () => { changes += 1; } });
  const changesAfter = (action: () => void) => {
    changes = 0;
    action();
    return changes;
  };
  const template = "/app:/Templates/Skills/Shockaxe.txt";
  assert.equal(changesAfter(() => fileSystem.close({ path: template, flags: 0o1101 })), 1);
  assert.equal(changesAfter(() => fileSystem.unlink("Templates\\Skills\\Shockaxe.txt")), 1);
  assert.equal(changesAfter(() => fileSystem.rename("Templates\\Equipment\\A.txt", "Templates\\Equipment\\B.txt")), 1);
  assert.equal(changesAfter(() => fileSystem.close({ path: template, flags: 0 })), 0);
  assert.equal(changesAfter(() => fileSystem.close({ path: "/app:/gw.cfg", flags: 2 })), 0);
});

test("blocks game startup and reports an IndexedDB restore failure", () => {
  const error = new Error("restore failed");
  const result = fixture({ restoreError: error });
  assert.deepEqual(result.failures, [error]);
  assert.equal(result.calls.includes("sync:false"), false);
  assert.equal(
    result.calls.includes("remove:gw-persistent-filesystem"),
    false,
  );
});

test("saves nothing over the stored files until they are back in the folder", () => {
  const save = ({ calls, fileSystem, IDBFS }: ReturnType<typeof fixture>) => {
    calls.length = 0;
    let answered = false;
    fileSystem.syncfs(false, (error) => { answered = error === undefined; });
    IDBFS.queuePersist();
    assert.ok(answered, "the closing window gets its answer");
    return calls;
  };
  // Closed after the restore failed, and while it still runs.
  assert.deepEqual(save(fixture({ restoreError: new Error("restore failed") })), []);
  assert.deepEqual(save(fixture({ syncNever: true })), []);
  assert.deepEqual(save(fixture()), ["sync:false", "autosave"]);
});

test("blocks game startup when the directory invariant cannot be persisted", () => {
  const error = new Error("persist failed");
  const result = fixture({ persistError: error });
  assert.deepEqual(result.failures, [error]);
  assert.equal(
    result.calls.includes("remove:gw-persistent-filesystem"),
    false,
  );
});

test("blocks game startup when IndexedDB synchronization stalls", () => {
  const result = fixture({ syncNever: true });
  assert.equal(result.failures.length, 1);
  assert.match(String(result.failures[0]), /sync timed out/);
  assert.equal(
    result.calls.includes("remove:gw-persistent-filesystem"),
    false,
  );
});

test("a save that fails during play is told once, tried again, and told when it works", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const told: boolean[] = [];
  let error: Error | undefined;
  const { calls, IDBFS } = fixture({
    savingFailed: (failing) => { told.push(failing); },
    save: (callback) => callback(error),
  });
  const autosave = () => IDBFS.syncfs({}, false, () => undefined);
  autosave();
  assert.deepEqual(told, []);
  error = new Error("QuotaExceededError");
  autosave();
  autosave();
  assert.deepEqual(told, [true]);
  calls.length = 0;
  t.mock.timers.tick(30_000);
  assert.deepEqual(calls, ["sync:false"], "one retry");
  error = undefined;
  autosave();
  assert.deepEqual(told, [true, false]);
  t.mock.timers.tick(60_000);
  assert.deepEqual(calls, ["sync:false"]);
});
