/**
 * Owns when a queued command may act on the game server: only while the client
 * is connected to a game server and its map is loaded.
 *
 * The client clears its connection as soon as the socket closes, before it
 * unloads the map, and its packet sender aborts the whole client when there is
 * none. A command can be queued just before that, so the renderer's own checks
 * are too early. This gate asks again on the game thread, directly before the
 * command runs.
 */
import { createHash } from "node:crypto";
import { concat, readSleb, readUleb } from "../../main/core/wasm-binary.js";
import { deriveResignAction } from "./enhancement-resign-proof.js";
import type { EnhancementPlayRegionLayout } from "../../shared/enhancement-config.js";
import type { KnownEnhancementBuild } from "./enhancement-build-model.js";
import type { ModuleShape } from "./enhancement-evidence-types.js";
import { call, i32Const, i32Load, op } from "./wasm-emit.js";
import { instructionStarts } from "./wasm-instruction-evidence.js";

type GateLayout = Pick<EnhancementPlayRegionLayout,
  "contextRoot" | "gameContextSlot" | "characterContext" | "currentInstanceType">;

/**
 * Finds the client's own accessor for its game-server connection. Every
 * certified packet sender asks it for the connection, and nothing else there
 * takes no argument and returns a word. The accessor may only load one static.
 */
export function gameConnectionAccessor(module: ModuleShape, build: KnownEnhancementBuild): number | null {
  const bodyOf = (index: number) => module.bodies[index - module.functionImportCount];
  const returnsOneWord = (index: number) => {
    const typeIndex = module.functionTypeIndices[index];
    const type = typeIndex === undefined ? undefined : module.types[typeIndex];
    return type?.params.length === 0 && type.results.length === 1 && type.results[0] === 0x7f;
  };
  const selected = [...(build.teamApply?.entries ?? []), build.whisperChat, build.resignAction]
    .filter((sender) => sender !== undefined);
  // Travel or storage alone names no sender: prove the native chat sender for it.
  const proved = selected.length > 0 ? null : deriveResignAction(module);
  const senders = proved ? [proved] : selected;
  const found = new Set<number>();
  for (const sender of senders) {
    const body = bodyOf(sender.functionIndex);
    if (!body || createHash("sha256").update(body).digest("hex") !== sender.bodySha256) return null;
    const accessors = new Set(instructionStarts(body).filter((at) => body[at] === 0x10)
      .map((at) => readUleb(body, { offset: at + 1 })).filter(returnsOneWord));
    if (accessors.size !== 1) return null;
    for (const accessor of accessors) found.add(accessor);
  }
  const [accessor] = found;
  const body = accessor === undefined ? undefined : bodyOf(accessor);
  if (accessor === undefined || found.size !== 1 || !body || body[0] !== 0 || body[1] !== 0x41) return null;
  const cursor = { offset: 2 };
  const base = readSleb(body, cursor);
  if (body[cursor.offset++] !== 0x28 || readUleb(body, cursor) !== 2) return null;
  const address = base + readUleb(body, cursor);
  return address > 0 && cursor.offset === body.length - 1 && body[cursor.offset] === 0x0b ? accessor : null;
}

/** Proof that a command asks the live client first. The queue cannot be built without one. */
export class CommandGate {
  /** An expression that is 1 while a command may reach the game server. */
  readonly ready: Uint8Array;

  private constructor(ready: Uint8Array) { this.ready = ready; }

  /** Connected, and in an outpost (0) or explorable area (1); 2 is a loading map. */
  static of(accessor: number, layout: GateLayout): CommandGate {
    const step = (pointer: Uint8Array, offset: number) => concat(pointer, i32Load(offset));
    const contexts = step(i32Const(layout.contextRoot), 0);
    const game = step(contexts, layout.gameContextSlot * 4);
    const character = step(game, layout.characterContext);
    const unless = (pointer: Uint8Array) => concat(pointer, op(0x45, 0x04, 0x40), i32Const(0), op(0x0c, 1, 0x0b));
    return new CommandGate(concat(op(0x02, 0x7f),
      unless(call(accessor)), unless(contexts), unless(game), unless(character),
      step(character, layout.currentInstanceType), i32Const(1), op(0x4d), op(0x0b)));
  }
}
