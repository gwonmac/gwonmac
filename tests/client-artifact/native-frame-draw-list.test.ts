/**
 * Executes the official frame draw loop to show why no native graphics call may run while the
 * client's frame is suspended (app/renderer/client-frame.ts): clearing the draw list between two
 * of its draws makes the client abort on its own list check.
 */
import { retainedClientFixture } from "../fixtures/retained-client.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { staticOperands } from "../../app/client/certification/relocation-identity.js";
import { wasmEvidence } from "../../app/client/certification/wasm-evidence.js";
import { concat, encodeCode, encodeSection, parseCode, sectionById, splitSections, uleb, WASM_HEADER } from "../../app/main/core/wasm-binary.js";
import { encodeName } from "../../app/client/certification/cartography-transform-internals.js";

test("clearing the native draw list during a suspended draw aborts on index < m_count", async () => {
  assert.ok(process.env.GW_CLIENT_WASM);
  const input = new Uint8Array(await readFile(process.env.GW_CLIENT_WASM));
  const evidence = wasmEvidence(input); assert.ok(evidence); const module = evidence.moduleView();
  const fixture = retainedClientFixture(input);
  const clear = fixture.functionIndex(6593), draw = fixture.functionIndex(6594);
  const assertion = fixture.functionIndex(322), drawModels = fixture.functionIndex(2956);
  const [frameCount, modelCount, models, , entryCount, entries] = staticOperands(module, draw);
  assert.ok(frameCount && modelCount && models && entryCount && entries);
  const sections = splitSections(input), code = parseCode(sectionById(sections, 10));
  const kept = [clear, draw];
  const decoded = evidence.decodeFunctions([]);
  const sitesOf = (index: number) => [...decoded.find((row) => row.functionIndex === index)!.callSites]
    .flatMap(([target, sites]) => sites.map((site) => ({ ...site, target }))).sort((a, b) => a.offset - b.offset);
  const peers = [...new Set(kept.flatMap(sitesOf).map(({ target }) => target))].filter((index) => !kept.includes(index));
  const indexOf = (target: number) => kept.includes(target) ? peers.length + kept.indexOf(target) : peers.indexOf(target);
  const bodies = kept.map((index) => {
    const body = code[index - module.functionImportCount]!;
    let cursor = 0; const parts: Uint8Array[] = [];
    for (const site of sitesOf(index)) {
      parts.push(body.slice(cursor, site.offset + 1), uleb(indexOf(site.target)));
      cursor = site.operandEnd;
    }
    return concat(...parts, body.slice(cursor));
  });
  const section = (id: number, bytes: Uint8Array) => encodeSection({ id, body: bytes });
  const typeOf = (index: number) => uleb(module.functionTypeIndices[index]!);
  const capsule = concat(WASM_HEADER, section(1, sectionById(sections, 1)),
    section(2, concat(uleb(peers.length), ...peers.map((index) => concat(encodeName("peer"), encodeName(String(index)),
      Uint8Array.of(0), typeOf(index))))),
    section(3, concat(uleb(kept.length), ...kept.map(typeOf))), section(5, Uint8Array.of(1, 0, 128, 1)),
    // The client's stack pointer: one mutable i32 at 32768.
    section(6, concat(Uint8Array.of(1, 0x7f, 1, 0x41, 0x80, 0x80, 0x02, 0x0b))),
    section(7, concat(uleb(3), encodeName("clear"), Uint8Array.of(0), uleb(peers.length),
      encodeName("draw"), Uint8Array.of(0), uleb(peers.length + 1), encodeName("memory"), Uint8Array.of(2, 0))),
    section(10, encodeCode(bodies)));
  let draws = 0; let duringDraw = () => {};
  // Execute the real loop and the real clear; only the drawing itself and assertion reporting are stubbed.
  const imports = Object.fromEntries(peers.map((index) => [String(index), (...args: number[]) => {
    if (index === assertion) throw new Error(`native assertion line ${args[2]}`);
    if (index === drawModels) { draws += 1; duringDraw(); }
    return 0;
  }]));
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(capsule)), { peer: imports });
  const memory = exports.memory, clearList = exports.clear, drawFrame = exports.draw;
  assert.ok(memory instanceof WebAssembly.Memory && typeof clearList === "function" && typeof drawFrame === "function");
  const view = new DataView(memory.buffer);
  const list = 65536, records = 69632;
  const prepare = () => {
    draws = 0;
    // One visible frame and two cached draws (kind 0) of one model each.
    for (const [address, value] of [[frameCount, 1], [models, list], [modelCount, 2], [entries, records], [entryCount, 2]] as const) {
      view.setUint32(address, value, true);
    }
    [0, 0, 1, 0, 1, 1].forEach((value, at) => view.setUint32(records + at * 4, value, true));
  };
  prepare();
  assert.doesNotThrow(() => drawFrame(0, 0));
  assert.equal(draws, 2, "an undisturbed frame draws both entries");
  prepare(); duringDraw = () => { duringDraw = () => {}; clearList(); };
  assert.throws(() => drawFrame(0, 0), /native assertion line 587/, "Array.h:587 is index < m_count");
  prepare(); clearList();
  assert.doesNotThrow(() => drawFrame(0, 0), "the same clear between two frames is safe");
});
