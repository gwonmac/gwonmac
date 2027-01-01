import assert from "node:assert/strict";
import test from "node:test";
import { physicalKey } from "../../app/renderer/physical-key.js";

test("numpad operators do not act as main-block keys or as numpad 8", () => {
  // The browser's own value, on a US and on a German layout.
  for (const [code, typed, client] of [
    ["NumpadAdd", "+", "Add"],
    ["NumpadSubtract", "-", "Subtract"],
    ["NumpadMultiply", "*", "Multiply"],
    ["NumpadDivide", "/", "Divide"],
    ["NumpadDecimal", ".", "Decimal"],
    ["NumpadDecimal", ",", "Decimal"],
    // The client tells these from the main block by `code`.
    ["Numpad8", "8", "8"],
    ["NumpadEnter", "Enter", "Enter"],
    ["Minus", "ß", "-"],
    ["Slash", "-", "/"],
  ] as const) assert.equal(physicalKey(code, typed), client, `${code} typed ${typed}`);
});
