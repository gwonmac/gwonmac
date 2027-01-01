/**
 * Owns the one durable, bounded document of starred offers and players.
 * Feed history remains transient; only explicit player choices reach disk.
 */
import {
  EMPTY_TRADE_SAVED_STATE,
  changeTradeSaved,
  parseTradeSavedState,
  type TradeSavedChange,
  type TradeSavedState,
} from "../../../shared/trade-chat.js";
import { jsonDocument } from "../../../main/core/json-document.js";

const savedDocument = jsonDocument({ parse: parseTradeSavedState, empty: EMPTY_TRADE_SAVED_STATE, name: "saved trade offers" });

export class TradeSavedStore {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  get(): Promise<TradeSavedState> {
    return savedDocument.run(this.#path, async (saved) => saved);
  }

  /** Changes the stored document, so two game windows keep each other's choices. */
  update(change: TradeSavedChange): Promise<TradeSavedState> {
    return savedDocument.run(this.#path, async (stored, save) => {
      const saved = changeTradeSaved(stored, change);
      await save(saved);
      return saved;
    });
  }
}
