/**
 * Knows whether the client is in the middle of a frame, and holds native graphics calls back
 * until that frame ends.
 *
 * The client can suspend inside a frame, for example while it waits for a texture. The browser
 * then runs our animation frames and timers in the middle of the client's draw loop. Withdrawing
 * a HUD label or Compass artwork there empties the list the loop is walking, and the client
 * aborts with `index < m_count` (Array.h:587).
 *
 * `client-exit.ts` drives the main loop and reports each run here. Each window holds one client,
 * so this state is shared. A run that fails or aborts never ends: a dead client gets no more calls.
 */

let unfinishedRuns = 0;
const waiting = new Map<unknown, () => void>();

/** True from the start of a main-loop run until it has returned, suspended time included. */
export function clientFrameUnfinished(): boolean {
  return unfinishedRuns > 0;
}

/**
 * Runs `action` now, or once right after the client's unfinished frame. Waiting actions keep
 * their order; a second request with the same `key` replaces the first one in its place.
 */
export function betweenClientFrames(key: unknown, action: () => void): void {
  if (unfinishedRuns > 0) waiting.set(key, action);
  else action();
}

export function clientFrameStarted(): void {
  unfinishedRuns += 1;
}

export function clientFrameFinished(): void {
  unfinishedRuns -= 1;
  if (unfinishedRuns > 0) return;
  const actions = [...waiting.values()];
  waiting.clear();
  for (const action of actions) {
    try {
      action();
    } catch {
      // One line, no error text: a message can carry paths or game values.
      console.error("[err] a native graphics change failed after the client's frame; the others go on");
    }
  }
}
