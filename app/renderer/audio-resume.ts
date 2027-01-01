/**
 * Starts the game's sound again after the system paused it.
 *
 * The client's audio library listens for input once, for its first start. It
 * never looks again, so an audio context that is suspended later stays silent
 * until the game restarts. The library publishes its context nowhere; this
 * module therefore notes every context the page creates and resumes those that
 * stopped on the player's next click or key press.
 *
 * Install it before the client's script runs.
 */
interface AudioResumeWindow {
  AudioContext?: new (options?: AudioContextOptions) => AudioContext;
  addEventListener(type: 'pointerdown' | 'keydown', listener: () => void, capture: boolean): void;
}

interface AudioResumeOptions {
  readonly window: AudioResumeWindow;
  readonly onFailure: (error: unknown) => void;
  readonly log: (...values: unknown[]) => void;
}

export function installAudioResume({ window, onFailure, log }: AudioResumeOptions): void {
  const Original = window.AudioContext;
  if (!Original) return;
  const contexts = new Set<AudioContext>();
  window.AudioContext = class extends Original {
    constructor(options?: AudioContextOptions) {
      super(options);
      contexts.add(this);
    }
  };
  const resume = () => {
    for (const context of contexts) {
      if (context.state === 'closed') contexts.delete(context);
      else if (context.state !== 'running') {
        context.resume().then(() => log('audio: resumed')).catch(onFailure);
      }
    }
  };
  window.addEventListener('pointerdown', resume, true);
  window.addEventListener('keydown', resume, true);
}
