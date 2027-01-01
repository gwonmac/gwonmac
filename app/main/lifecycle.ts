/**
 * Quit ordering: the registry of cleanup tasks and the one pass that runs them.
 *
 * Tasks run in reverse registration order, so a subsystem is torn down before
 * whatever it was built on. The pass runs at most once; a second quit request or an
 * update install awaits the pass already running, and a task that throws is recorded and stepped over
 * rather than abandoning the tasks behind it — a socket left open because a
 * settings write failed is exactly the quit that strands a process. Diagnostics
 * are flushed last, once every task has had its chance to record something.
 *
 * Cleanup cannot be taken back, so what the player may still decide comes before it: the one quit
 * check, which a quit request and an update install ask first.
 *
 * Sandbox enabling lives here for the same reason: it is the other thing that
 * must happen at a fixed point in the application's life, before `ready` or not
 * at all.
 */
import { app } from "electron";
import { errorCode } from "../shared/errors.js";
import { flushDiagnostics, logEvent } from "./diagnostics.js";

export type CleanupTask = () => void | Promise<void>;

const cleanups: CleanupTask[] = [];
let quitting = false;

export function isQuitting(): boolean {
  return quitting;
}

export function onAppQuit(task: CleanupTask): () => void {
  cleanups.push(task);
  return () => {
    const i = cleanups.indexOf(task);
    if (i >= 0) cleanups.splice(i, 1);
  };
}

let quitCheck: () => Promise<boolean> = async () => true;

/** The one question before cleanup. It answers false when the player chose to stay. */
export function onQuitCheck(check: () => Promise<boolean>): void {
  quitCheck = check;
}

/** Whether cleanup may start. A check that fails does not keep the app open. */
export async function mayQuit(): Promise<boolean> {
  if (quitting) return true;
  try {
    return await quitCheck();
  } catch (err) {
    console.error("quit check failed", err);
    return true;
  }
}

/**
 * How long the whole pass may take before the process leaves anyway.
 *
 * A quit request is answered by cancelling the quit and running cleanup, so
 * until cleanup finishes the application is still there — and Cmd+Q, having
 * already been consumed, looks like it did nothing. Every task is meant to be
 * quick, but two of them are not bounded by anything of their own: the
 * renderer filesystem sync waits out `RENDERER_COMMAND_TIMEOUT_MS`, and the
 * client shutdown awaits an in-flight game update. This is the ceiling on all
 * of it, chosen to sit above one renderer command and below the point where a
 * person presses Cmd+Q a second time.
 */
export const QUIT_CLEANUP_DEADLINE_MS = 6_000;

let cleanupPass: Promise<void> | undefined;

/**
 * Runs the pass once. Every later caller gets the same promise, so one that
 * must not proceed until cleanup is done (an update install that is about to
 * exit the process) waits for the pass already running instead of racing it.
 */
export function runQuitCleanup(): Promise<void> {
  quitting = true;
  return (cleanupPass ??= runCleanupPass());
}

async function runCleanupPass(): Promise<void> {
  logEvent({ k: "quit.cleanupStarted" });
  const tasks = [...cleanups].reverse();
  cleanups.length = 0;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<"timed-out">((resolve) => {
    deadline = setTimeout(() => resolve("timed-out"), QUIT_CLEANUP_DEADLINE_MS);
  });
  const pass = (async () => {
    for (const task of tasks) {
      try {
        await task();
      } catch (err) {
        logEvent({ k: "quit.cleanupFailed", code: errorCode(err) });
        // The prose stays on the developer console, which is not exported.
        console.error("quit cleanup failed", err);
      }
    }
  })();
  const outcome = await Promise.race([pass.then(() => "completed" as const), expired]);
  // A task still running past the deadline keeps running; nothing here can
  // cancel it. What the deadline buys is that the process no longer waits for
  // it, and that the record says which of the two happened.
  logEvent(
    outcome === "completed"
      ? { k: "quit.cleanupCompleted" }
      : { k: "quit.cleanupTimedOut" },
  );
  try {
    // The final write is part of cleanup, not an operation after it. Reuse the
    // same deadline so a recorder blocked on the filesystem cannot strand the
    // process after every registered task has already been bounded.
    await Promise.race([flushDiagnostics(), expired]);
  } catch (err) {
    // There is nowhere durable left to report a recorder failure. Keep the
    // developer console useful without making diagnostics a prerequisite for
    // quitting or installing an already-downloaded update.
    console.error("quit diagnostics flush failed", err);
  } finally {
    clearTimeout(deadline);
  }
}

/** Call before ready. Enables Chromium renderer sandboxing. */
export function enableSandboxBeforeReady(): void {
  app.enableSandbox();
}

export function wireLifecycle(): void {
  let asking = false;
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    logEvent({ k: "app.beforeQuit" });
    void mayQuit().then((leave) => {
      asking = false;
      if (leave) void runQuitCleanup().finally(() => app.exit(0));
    });
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
