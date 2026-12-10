/**
 * Defines the one shared scratch-memory layout for native move payloads,
 * in-flight destination claims, and trade actions the server has not confirmed.
 */
export const QUICK_ITEM_MOVE_PAYLOAD_BYTES = 28;
export const QUICK_ITEM_MOVE_PROMPT = Object.freeze({
  item: QUICK_ITEM_MOVE_PAYLOAD_BYTES,
  sourceKey: QUICK_ITEM_MOVE_PAYLOAD_BYTES + 4,
  quantity: QUICK_ITEM_MOVE_PAYLOAD_BYTES + 8,
  direction: QUICK_ITEM_MOVE_PAYLOAD_BYTES + 12,
});
export const QUICK_ITEM_MOVE_RESERVATION_OFFSET = QUICK_ITEM_MOVE_PROMPT.direction + 4;
export const QUICK_ITEM_MOVE_RESERVATION_COUNT = 64;
// Each claim tracks the expected endpoints of one pending native move.
export const QUICK_ITEM_MOVE_RESERVATION = Object.freeze({
  source: 0, remaining: 4, destination: 8, expected: 12, started: 16, sourceKey: 20,
});
export const QUICK_ITEM_MOVE_RESERVATION_BYTES = QUICK_ITEM_MOVE_RESERVATION.sourceKey + 4;
// A trade offer holds seven items, so at most seven adds or removals can wait
// for the server at once. The offer list changes only when the server confirms.
export const QUICK_ITEM_MOVE_TRADE_OFFER_ITEMS = 7;
export const QUICK_ITEM_MOVE_TRADE_PENDING_OFFSET = QUICK_ITEM_MOVE_RESERVATION_OFFSET
  + QUICK_ITEM_MOVE_RESERVATION_COUNT * QUICK_ITEM_MOVE_RESERVATION_BYTES;
export const QUICK_ITEM_MOVE_TRADE_PENDING = Object.freeze({ item: 0, action: 4, started: 8 });
export const QUICK_ITEM_MOVE_TRADE_PENDING_BYTES = QUICK_ITEM_MOVE_TRADE_PENDING.started + 4;
export const QUICK_ITEM_MOVE_SCRATCH_BYTES = QUICK_ITEM_MOVE_TRADE_PENDING_OFFSET
  + QUICK_ITEM_MOVE_TRADE_OFFER_ITEMS * QUICK_ITEM_MOVE_TRADE_PENDING_BYTES;
