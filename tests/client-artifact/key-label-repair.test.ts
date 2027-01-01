/**
 * Qualification of the key label repair on retained clients. The labels are
 * read by running the client's own key-name function, before and after.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  concat,
  encodeCode,
  encodeSection,
  parseCode,
  sectionById,
  splitSections,
  uleb,
  vectorPayload,
  WASM_HEADER,
} from "../../app/main/core/wasm-binary.js";
import {
  deriveKeyLabelRepairStage,
  isKeyLabelRepairBuild,
  rewriteWithBuild,
} from "../../app/client/certification/key-label-repair.js";
import { wasmEvidence } from "../../app/client/certification/wasm-evidence.js";
import { encodeName, i32Const, i32Load, i32Load16u, localGet, op } from "../../app/client/certification/wasm-emit.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const paths = [process.env.GW_CLIENT_WASM_PREVIOUS, process.env.GW_CLIENT_WASM]
  .filter((value): value is string => Boolean(value));

/** The module with some function bodies replaced and, optionally, one more export. */
function rebuild(
  input: Uint8Array,
  replaced: ReadonlyMap<number, Uint8Array>,
  exported: Readonly<{ name: string; index: number }> | null = null,
): Uint8Array {
  const sections = splitSections(input);
  const imports = wasmEvidence(input)!.moduleView().functionImportCount;
  const bodies = parseCode(sectionById(sections, 10));
  for (const [index, body] of replaced) bodies[index - imports] = body;
  const exports = vectorPayload(sectionById(sections, 7));
  return concat(WASM_HEADER, ...sections.map((section) => encodeSection(
    section.id === 10 ? { id: 10, body: encodeCode(bodies) }
      : section.id === 7 && exported ? {
        id: 7,
        body: concat(uleb(exports.count + 1), exports.entries, encodeName(exported.name), op(0), uleb(exported.index)),
      } : section,
  )));
}

const NUMBERED = 0x10000;
const NAMED = 0x20000;

/** What the client's key-name function shows: a character, `<number>` for F1 to F12, or the key's own name. */
function labels(input: Uint8Array, helper: number): (key: number) => string {
  const evidence = wasmEvidence(input)!;
  const keyName = evidence.decodeFunctions([]).find((entry) => entry.callSites.has(helper))!;
  const [, format, name] = [...keyName.callSites]
    .sort(([, left], [, right]) => left[0]!.offset - right[0]!.offset)
    .map(([index]) => index);
  // The two text lookups need a running game. Answer with what they were asked for.
  const module = new WebAssembly.Module(Buffer.from(rebuild(input, new Map([
    [format!, concat(op(0),
      localGet(2), i32Load(), i32Load16u(), localGet(2), i32Load(), i32Const(NUMBERED), op(0x6a),
      localGet(1), i32Const(7), op(0x46, 0x1b, 0x0b))],
    [name!, concat(op(0), i32Const(NAMED), op(0x0b))],
  ]), { name: "gwonmac_test_key_name", index: keyName.functionIndex })));
  const imports: Record<string, Record<string, unknown>> = {};
  for (const entry of WebAssembly.Module.imports(module)) {
    assert.equal(entry.kind, "function");
    (imports[entry.module] ??= {})[entry.name] = () => 0;
  }
  const instance = new WebAssembly.Instance(module, imports as WebAssembly.Imports);
  const show = instance.exports.gwonmac_test_key_name as (key: number) => number;
  return (key) => {
    const answer = show(key);
    return answer === NAMED ? "name" : answer >= NUMBERED ? `<${answer - NUMBERED}>` : String.fromCharCode(answer);
  };
}

const range = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

for (const path of paths) {
  test(`the key label repair proves and shows each key as itself: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const stage = deriveKeyLabelRepairStage(official);
    assert.ok(stage, "the retained client must prove the key labels");
    const { build, output } = stage;
    assert.equal(isKeyLabelRepairBuild(build, sha256(official)), true);
    assert.equal(isKeyLabelRepairBuild(build, sha256(output)), false, "a record proves only its own input");
    assert.equal(sha256(rewriteWithBuild(official, build)), build.derivations[sha256(official)]);
    assert.equal(deriveKeyLabelRepairStage(output), null, "a repaired module is not repaired twice");

    const before = labels(official, build.characterFunctionIndex);
    const after = labels(output, build.characterFunctionIndex);
    const shown = (show: (key: number) => string, first: number, last: number) => range(first, last).map(show).join("");
    assert.equal(shown(before, 65, 90), "BCDEFGHIJKLMNOPQRSTUVWXYZ[");
    assert.equal(shown(before, 48, 57), "123456789:");
    assert.equal(shown(before, 32, 43), "!\"#$%&'()*+,");
    assert.equal(shown(after, 65, 90), "ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    assert.equal(shown(after, 48, 57), "0123456789");
    assert.equal(shown(after, 32, 43), "<1><2><3><4><5><6><7><8><9><10><11><12>");
    // Modifiers, punctuation, Space, arrows, the numpad and mouse buttons keep the client's own names.
    for (const key of [...range(0, 31), ...range(91, 106), ...range(128, 297)]) {
      assert.equal(after(key), before(key), `key ${key}`);
    }
  });

  test(`a client whose label code or key numbering changed is refused: ${path}`, async () => {
    const official = new Uint8Array(await readFile(path));
    const build = deriveKeyLabelRepairStage(official)!.build;
    const helper = build.characterFunctionIndex;
    const fixed = rebuild(official, new Map([[helper, concat(op(0), localGet(0), i32Const(0), op(0x6a, 0x0b))]]));
    assert.equal(deriveKeyLabelRepairStage(fixed), null, "ArenaNet corrected the answer");
    assert.throws(() => rewriteWithBuild(fixed, build), /not the certified body/);

    const exported = rebuild(official, new Map(), { name: "another_user", index: helper });
    assert.equal(deriveKeyLabelRepairStage(exported), null, "the answer has another user");

    const record = new Uint8Array(20);
    record.set([75, 0, 0, 0, "K".charCodeAt(0)]);
    const at = Buffer.from(official).indexOf(record);
    assert.ok(at > 0);
    const renumbered = official.slice();
    renumbered[at] = 74;
    assert.equal(deriveKeyLabelRepairStage(renumbered), null, "the input table numbers K differently");
  });
}
