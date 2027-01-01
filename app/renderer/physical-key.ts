/**
 * The key name the official client receives for a physical key.
 *
 * ArenaNet's web client identifies a binding by `KeyboardEvent.key`, which is a
 * character of the active keyboard layout. Each position gets one stable name
 * from the client's own key table instead: the US character on the main block,
 * and the table's names for the numpad operators. Browsers send those operators
 * as `+ - * / .`, which the client reads as main-block keys; `*` even becomes
 * numpad 8, because the main block has it on the 8 key.
 *
 * The digits and Enter of the numpad pass through: the client tells them apart
 * by `code`. So do ISO and JIS extra keys, which its table does not hold.
 */
const CLIENT_KEY_NAMES: Readonly<Record<string, string>> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'Add',
  NumpadSubtract: 'Subtract',
  NumpadMultiply: 'Multiply',
  NumpadDivide: 'Divide',
  NumpadDecimal: 'Decimal',
};

export const physicalKey = (code: string, fallback: string): string => {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return CLIENT_KEY_NAMES[code] ?? fallback;
};
