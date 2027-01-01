/**
 * Owns the one transient status line beside the Guild Wars login screen.
 * Steam refusal and automatic return share this owner so an older timeout
 * cannot hide a newer message. The same line says during play when game files cannot be saved.
 */
import { savingCopy } from './failure-messages.js';


export type LoginStatus = Readonly<{
  show(text: string, durationMs?: number): void;
  clear(): void;
  dispose(): void;
}>;

export function installLoginStatus(element: HTMLElement | null): LoginStatus {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (element) element.hidden = true;
  };

  const show = (text: string, durationMs?: number) => {
    clear();
    if (!element) return;
    element.textContent = text;
    element.hidden = false;
    if (durationMs === undefined) return;
    timer = setTimeout(() => {
      timer = null;
      element.hidden = true;
    }, durationMs);
  };

  return Object.freeze({ show, clear, dispose: clear });
}

/** What can fail on its own: the game's files in this window, and its templates in the account library. */
export type SavingPart = "files" | "templates";

/** Says once that saving fails, and once that it works again, however many saves that takes. */
export function createSavingStatus(show: LoginStatus["show"]): (part: SavingPart, failing: boolean) => void {
  const broken = new Set<SavingPart>();
  return (part, failing) => {
    const before = broken.size > 0;
    if (failing) broken.add(part);
    else broken.delete(part);
    if (broken.size > 0 !== before) show(savingCopy(!before), before ? 8_000 : 20_000);
  };
}
