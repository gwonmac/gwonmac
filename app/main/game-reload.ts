/**
 * The one account-local game reload workflow.
 *
 * Main owns navigation and native sockets, so renderer warnings, menu actions,
 * and crash recovery all ask this owner instead of reloading their own page.
 * A relog intent belongs to the exact BrowserWindow and is consumed once by
 * the replacement document; it cannot move with focus to another account.
 */
import type { BrowserWindow } from "electron";
import type { GameReloadCause, RendererCommandOutcome } from "../shared/contracts.js";
import type { AppSettings } from "../shared/settings/index.js";
import type { SocketManager } from "./core/sockets.js";
import type { logEvent } from "./diagnostics.js";

const RELOG_INTENT_BUDGET_MS = 5 * 60_000;

type RelogIntent = Readonly<{
  expiresAt: number;
  sourceDocumentId: number;
}>;

export interface GameReloadDependencies {
  sockets: Pick<SocketManager, "closeAll">;
  getSettings(): Promise<AppSettings>;
  diagnosticOwner(win: BrowserWindow): number;
  record: typeof logEvent;
  /** Saves the game files; `leave` is false when the player chose to stay after a failed save. */
  save(win: BrowserWindow): Promise<Readonly<{ leave: boolean; outcome: RendererCommandOutcome }>>;
  load(win: BrowserWindow, url: string): Promise<void>;
  rendererUrl: string;
}

export class GameReloader {
  private readonly active = new WeakMap<BrowserWindow, Promise<boolean>>();
  private readonly relogIntents = new WeakMap<BrowserWindow, RelogIntent>();
  private readonly dependencies: GameReloadDependencies;

  constructor(dependencies: GameReloadDependencies) {
    this.dependencies = dependencies;
  }

  /** False when the player chose to keep playing; the game is then untouched. */
  reload(win: BrowserWindow, cause: GameReloadCause): Promise<boolean> {
    const current = this.active.get(win);
    if (current) return current;

    const operation = this.reloadOnce(win, cause).finally(() => {
      this.active.delete(win);
    });
    this.active.set(win, operation);
    return operation;
  }

  claimRelogIntent(win: BrowserWindow): boolean {
    const intent = this.relogIntents.get(win);
    if (!intent) return false;
    if (
      Date.now() > intent.expiresAt
      || win.webContents.mainFrame.routingId === intent.sourceDocumentId
    ) {
      if (Date.now() > intent.expiresAt) {
        this.relogIntents.delete(win);
        this.dependencies.record(
          { k: "relog.skipped", reason: "intent-expired" },
          this.dependencies.diagnosticOwner(win),
        );
      }
      return false;
    }
    this.relogIntents.delete(win);
    return true;
  }

  private async reloadOnce(
    win: BrowserWindow,
    cause: GameReloadCause,
  ): Promise<boolean> {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return true;
    const ownerId = this.dependencies.diagnosticOwner(win);
    const autoRelogAfterReload = (
      await this.dependencies.getSettings()
    ).autoRelogAfterReload;
    this.dependencies.record({ k: "gameReload.requested", cause }, ownerId);
    const { leave, outcome } = await this.dependencies.save(win);
    if (outcome !== "completed") {
      this.dependencies.record({ k: "gameReload.syncIncomplete", outcome }, ownerId);
    }
    if (!leave) return false;
    this.relogIntents.delete(win);
    if (win.isDestroyed() || win.webContents.isDestroyed()) return true;
    if (autoRelogAfterReload) {
      this.relogIntents.set(win, {
        expiresAt: Date.now() + RELOG_INTENT_BUDGET_MS,
        sourceDocumentId: win.webContents.mainFrame.routingId,
      });
    }
    this.dependencies.sockets.closeAll(win.webContents.id);
    try {
      await this.dependencies.load(win, this.dependencies.rendererUrl);
      this.dependencies.record({ k: "gameReload.loaded", cause }, ownerId);
      if (!autoRelogAfterReload) {
        this.dependencies.record(
          { k: "relog.skipped", reason: "disabled" },
          ownerId,
        );
      }
      return true;
    } catch (error) {
      this.relogIntents.delete(win);
      throw error;
    }
  }
}
