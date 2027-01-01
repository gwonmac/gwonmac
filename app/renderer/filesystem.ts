/**
 * ArenaNet's Emscripten client mounts IDBFS at app:, but it does so from
 * main() after preRun. The WASM can open and write files but has no mkdir
 * import, and it leaves the process working directory at the ephemeral MEMFS
 * root. Own the mount once, before main(), so every relative game file is
 * durable and the required template directories already exist.
 */
const MOUNT = 'app:';
const DEPENDENCY = 'gw-persistent-filesystem';
const SYNC_TIMEOUT_MS = 30_000;
const SAVE_RETRY_MS = 30_000;
// The two directories the game keeps build templates in. `template-store.ts`
// reads and writes the same two; it cannot import them from here, because this
// module is merged wholesale into the WASM host and may export only its
// installer. `tests/unit/the-template-directories-agree-across-the-renderer.test.ts`
// is what makes the two spellings a build failure instead of templates that
// quietly stop being found.
const REQUIRED_DIRECTORIES = [
  `${MOUNT}/Templates/Skills`,
  `${MOUNT}/Templates/Equipment`,
];

const TEMPLATE_FILE = /(?:^|\/)Templates\/(?:Skills|Equipment)\//i;
/** O_WRONLY | O_RDWR. */
const WRITE_ACCESS = 3;

type EmscriptenFileSystem = {
  analyzePath(path: string): { error: number; exists: boolean };
  readdir(path: string): string[];
  stat(path: string): { mode: number };
  isDir(mode: number): boolean;
  isFile(mode: number): boolean;
  readFile(path: string, options: { encoding: 'utf8' }): string;
  writeFile(path: string, data: string): void;
  chdir(path: string): void;
  lookupPath(path: string, options?: unknown): unknown;
  open(path: unknown, ...args: unknown[]): unknown;
  close(stream: { path?: string; flags?: number }): void;
  rename(oldPath: string, newPath: string): void;
  unlink(path: string): void;
  mknod(path: string, ...args: unknown[]): unknown;
  mkdir(path: string): void;
  mkdirTree(path: string): void;
  rmdir(path: string): void;
  symlink(oldPath: string, newPath: string): void;
  mount(type: unknown, options: { autoPersist: boolean }, path: string): void;
  syncfs(populate: boolean, callback: (error?: unknown) => void): void;
};

export type EmscriptenModule = {
  addRunDependency(name: string): void;
  removeRunDependency(name: string): void;
  preRun?: () => void;
};

// The generated glue publishes FS and IDBFS on the global object, and only once
// it has loaded — after this module is imported, before the preRun below runs.
// Nothing declares them, so the boundary is named here as the global object plus
// the two properties the runtime adds, rather than widened to `any`.
type EmscriptenRuntime = typeof globalThis & {
  FS: EmscriptenFileSystem;
  IDBFS: {
    queuePersist?(mount: unknown): void;
    syncfs?(mount: unknown, populate: boolean, callback: (error?: unknown) => void): void;
  };
};

export const installGameFilesystem = ({
  module,
  failed,
  log,
  restoreTemplates,
  templatesChanged,
  savingFailed,
}: {
  module: EmscriptenModule;
  failed(error: unknown): void;
  log(...values: unknown[]): void;
  restoreTemplates?(fs: EmscriptenFileSystem): Promise<void>;
  /** The game or this app wrote, renamed or deleted a template file. */
  templatesChanged?(): void;
  /** Saves during play began to fail (true), or work again (false). */
  savingFailed?(failing: boolean): void;
}) => {
  module.preRun = () => {
    module.addRunDependency(DEPENDENCY);
    const runtime = globalThis as EmscriptenRuntime;
    const fs = runtime.FS;
    const idbfs = runtime.IDBFS;
    let finished = false;

    const stop = (error: unknown) => {
      if (finished) return;
      finished = true;
      failed(error);
    };
    const ready = () => {
      if (finished) return;
      finished = true;
      watchSaves();
      log('persistent filesystem ready');
      module.removeRunDependency(DEPENDENCY);
    };
    // A save makes the stored files match the folder in memory, so it deletes every stored file
    // the folder lacks. Until the stored files are back in the folder, and for good when reading
    // them failed, that is all of them: closing the window then must not save. The client cannot
    // have written anything yet, so the answer is that nothing is left to save.
    const syncfs = fs.syncfs;
    const queuePersist = idbfs.queuePersist;
    fs.syncfs = (populate, callback) => {
      if (populate) syncfs.call(fs, populate, callback);
      else callback();
    };
    idbfs.queuePersist = () => {};
    const allowSaves = () => {
      fs.syncfs = syncfs;
      if (queuePersist) idbfs.queuePersist = queuePersist;
    };
    // The client saves by itself after each file it writes, and IDBFS drops the error of such a
    // save. Every save runs through here, so this hears it, and tries again until one works.
    const watchSaves = () => {
      const save = idbfs.syncfs;
      if (!save) return;
      let failing = false;
      let retry: ReturnType<typeof setTimeout> | undefined;
      idbfs.syncfs = (mount, populate, callback) =>
        save.call(idbfs, mount, populate, (error) => {
          clearTimeout(retry);
          if (error) retry = setTimeout(() => fs.syncfs(false, () => {}), SAVE_RETRY_MS);
          if (failing !== Boolean(error)) {
            failing = Boolean(error);
            savingFailed?.(failing);
          }
          callback(error);
        });
    };
    const sync = (populate: boolean, callback: (error?: unknown) => void) => {
      const timer = setTimeout(
        () => callback(new Error('persistent filesystem sync timed out')),
        SYNC_TIMEOUT_MS,
      );
      fs.syncfs(populate, (error) => {
        clearTimeout(timer);
        callback(error);
      });
    };

    try {
      if (fs.analyzePath(MOUNT).error) {
        fs.mkdir(MOUNT);
        fs.mount(idbfs, { autoPersist: true }, MOUNT);
      }
      sync(true, (restoreError) => {
        if (restoreError) {
          stop(restoreError);
          return;
        }
        allowSaves();
        try {
          for (const directory of REQUIRED_DIRECTORIES) {
            fs.mkdirTree(directory);
          }
          fs.chdir(MOUNT);
          const persist = () => {
          // Persist the directory invariant before the game can create a
          // template, screenshot, chat log, or diagnostic file beneath it.
          sync(false, (persistError) => {
            if (persistError) stop(persistError);
            else {
              // Normalize at the public operations, not only lookupPath:
              // rename/unlink derive a basename from their original argument
              // after lookup, which otherwise reintroduces the backslashes.
              const lookupPath = fs.lookupPath.bind(fs);
              const open = fs.open.bind(fs);
              const close = fs.close.bind(fs);
              const rename = fs.rename.bind(fs);
              const unlink = fs.unlink.bind(fs);
              const mknod = fs.mknod.bind(fs);
              const mkdir = fs.mkdir.bind(fs);
              const mkdirTree = fs.mkdirTree.bind(fs);
              const rmdir = fs.rmdir.bind(fs);
              const symlink = fs.symlink.bind(fs);
              const normalize = (file: string) =>
                file.includes('\\')
                  ? file.replace(/^\\+/, '').replaceAll('\\', '/')
                  : file;
              fs.lookupPath = (file, options) => {
                return lookupPath(normalize(file), options);
              };
              fs.open = (file, ...args) =>
                open(
                  typeof file === 'string' ? normalize(file) : file,
                  ...args,
                );
              const changed = (...files: string[]) => {
                if (files.some((file) => TEMPLATE_FILE.test(file))) templatesChanged?.();
              };
              // A write is complete when its stream closes; reads change nothing.
              fs.close = (stream) => {
                const { path = '', flags = 0 } = stream;
                close(stream);
                if ((flags & WRITE_ACCESS) !== 0) changed(path);
              };
              fs.rename = (oldPath, newPath) => {
                const from = normalize(oldPath);
                const to = normalize(newPath);
                rename(from, to);
                changed(from, to);
              };
              fs.unlink = (file) => {
                const target = normalize(file);
                unlink(target);
                changed(target);
              };
              fs.mknod = (file, ...args) => mknod(normalize(file), ...args);
              fs.mkdir = (file) => mkdir(normalize(file));
              fs.mkdirTree = (file) => mkdirTree(normalize(file));
              fs.rmdir = (file) => rmdir(normalize(file));
              fs.symlink = (oldPath, newPath) =>
                symlink(normalize(oldPath), normalize(newPath));
              ready();
            }
          });
          };
          if (restoreTemplates) void restoreTemplates(fs).then(persist).catch(stop);
          else persist();
        } catch (error) {
          stop(error);
        }
      });
    } catch (error) {
      stop(error);
    }
  };
};
