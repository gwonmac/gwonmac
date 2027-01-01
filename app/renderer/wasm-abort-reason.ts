/**
 * The renderer-side collapse of an Emscripten abort: prose in, closed
 * vocabulary, a non-text fingerprint and the client's function numbers out. This is the only shape allowed to
 * cross IPC — the abort message itself stays in this process.
 */
import type { WasmAbortReasonKind } from '../shared/diagnostics.js';
import { WASM_ABORT_STACK_FRAMES } from '../shared/wasm-abort.js';
import { parseWasmStack } from './wasm-memory-attribution.js';

/**
 * Ordered from most to least specific: an assertion message may also contain
 * the word "memory", and an OOM message mentions enlarging memory, so the
 * narrow shapes must win before the broad ones.
 */
export function classifyWasmAbortReason(reason: unknown): WasmAbortReasonKind {
  if (reason === undefined || reason === null || reason === '') {
    return 'unspecified';
  }
  const text = (
    reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)
  ).toLowerCase();
  if (text.includes('assert')) return 'assertion';
  if (
    text.includes('signature mismatch')
    || text.includes('null function')
    || text.includes('table index')
  ) {
    return 'indirectCall';
  }
  if (text.includes('out of bounds')) return 'memoryBounds';
  if (text.includes('unreachable')) return 'unreachable';
  if (text.includes('stack overflow') || text.includes('call stack')) {
    return 'stackOverflow';
  }
  if (
    text.includes('oom')
    || text.includes('enlarge memory')
    || text.includes('allocation failed')
  ) {
    return 'oom';
  }
  if (text.includes('native code called abort')) return 'nativeAbort';
  return 'other';
}

/**
 * FNV-1a over the abort text, the same non-text fingerprint renderer events
 * carry: identical causes cluster across sessions and machines while the
 * message itself stays on the machine it happened on.
 */
export function wasmAbortFingerprint(reason: unknown): string {
  const input = reason instanceof Error
    ? `${reason.name}:${reason.stack || reason.message}`
    : String(reason);
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index++) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * The client functions that were running, innermost first, as `function:offset` numbers. One
 * generic assertion sits in over a thousand functions, so the fingerprint alone cannot say where
 * the client stopped. A trap carries its own stack; an assertion is read from the abort call.
 */
export function wasmAbortStack(reason: unknown, abortStack: string): string {
  const trapped = reason instanceof Error ? parseWasmStack(reason.stack ?? '', WASM_ABORT_STACK_FRAMES) : [];
  const frames = trapped.length > 0 ? trapped : parseWasmStack(abortStack, WASM_ABORT_STACK_FRAMES);
  return frames.map(({ functionIndex, codeOffset }) => `${functionIndex}:${codeOffset}`).join(' ');
}
