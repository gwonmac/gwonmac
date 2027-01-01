/**
 * Proves the client's storage window for Vault Pages.
 *
 * Every function the transform wraps or calls has one exact reviewed body, or a
 * relocation of it that no other function shares. Those bodies fix the child
 * ids, messages and argument shapes the transform uses, so a storage window
 * ArenaNet changed in any way withdraws only this Feature.
 */
import type { KnownEnhancementBuild } from "./enhancement-build-model.js";
import type { ModuleShape } from "./enhancement-evidence-types.js";
import { staticOperands } from "./relocation-identity.js";
import { functionBody, functionBodySha256, uniqueExactFunction } from "./wasm-evidence.js";

type Proof = NonNullable<KnownEnhancementBuild["vaultPages"]>;
type Functions = Proof["functions"];

/**
 * Where the reviewed window creator first names the class of its text buttons
 * among its relocatable operands. A relinked client keeps the place, not the slot.
 */
const BUTTON_CLASS_ORDINAL = 11;
/** The reviewed scroll area names the class of its scrollbar first. */
const SCROLLBAR_CLASS_ORDINAL = 0;

/** `body` opens by taking 16 bytes from the stack pointer in `global`. */
function opensStackFrame(body: Uint8Array | null, global: number): boolean {
  if (!body || global > 0x7f) return false;
  const start = body.indexOf(0x23);
  const [index, ...padding] = body.subarray(start + 1, start + 6);
  // The client's linker writes the index as a padded five-byte integer.
  return start > 0 && start < 8 && index === (global | 0x80)
    && padding.join() === "128,128,128,0"
    && [0x41, 0x10, 0x6b].every((byte, offset) => body[start + 6 + offset] === byte);
}

export function deriveVaultPages(
  module: ModuleShape,
  baselines: readonly KnownEnhancementBuild[],
): Proof | null {
  for (const baseline of baselines) {
    const expected = baseline.vaultPages;
    if (!expected) continue;
    const located: Partial<Record<keyof Functions, Functions[keyof Functions]>> = {};
    let complete = true;
    for (const [name, entry] of Object.entries(expected.functions) as [keyof Functions, Functions[keyof Functions]][]) {
      const functionIndex = uniqueExactFunction(module, entry.bodySha256, entry.params, entry.results);
      if (functionIndex === null) {
        complete = false;
        break;
      }
      located[name] = Object.freeze({
        ...entry, functionIndex, bodySha256: functionBodySha256(module, functionIndex),
      });
    }
    if (!complete || !opensStackFrame(
      functionBody(module, located.createWindow!.functionIndex), expected.stackPointerGlobal,
    )) continue;
    const buttonClass = staticOperands(module, located.createWindow!.functionIndex)[BUTTON_CLASS_ORDINAL];
    const scrollbarClass = staticOperands(module, located.scrollbarOwner!.functionIndex)[SCROLLBAR_CLASS_ORDINAL];
    if (buttonClass === undefined || scrollbarClass === undefined) continue;
    return Object.freeze({
      buttonClass,
      scrollbarClass,
      stackPointerGlobal: expected.stackPointerGlobal,
      functions: Object.freeze(located as Functions),
    });
  }
  return null;
}
