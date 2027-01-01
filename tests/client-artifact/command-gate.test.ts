/**
 * Runs the transformed client's own command queue, packet builder and map reader. Without a
 * game-server connection, or with the map unloaded, the client's functions abort; the queue
 * must drop the command before it reaches them (app/client/certification/enhancement-command-gate.ts).
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { supportedEnhancementCapabilities } from "../../app/client/certification/enhancement-builds.js";
import { gameConnectionAccessor } from "../../app/client/certification/enhancement-command-gate.js";
import { transformEnhancementWasm } from "../../app/client/certification/enhancement-transform.js";
import { verifyLocalClientBytes } from "../../app/client/certification/local-client-verifier.js";
import { staticOperands } from "../../app/client/certification/relocation-identity.js";
import { rewriteTemplateSaveWasm } from "../../app/client/certification/template-save-compat.js";
import { encodeName } from "../../app/client/certification/wasm-emit.js";
import { wasmEvidence } from "../../app/client/certification/wasm-evidence.js";
import { concat, encodeCode, encodeSection, parseExports, sectionById, splitSections, uleb, WASM_HEADER } from "../../app/main/core/wasm-binary.js";

test("the command queue drops what the client would abort on without a connected map", { timeout: 60_000 }, async () => {
  assert.ok(process.env.GW_CLIENT_WASM);
  const input = new Uint8Array(await readFile(process.env.GW_CLIENT_WASM));
  const verified = verifyLocalClientBytes(input), build = verified.enhancementBuild;
  assert.ok(build?.teamApply && build.travelAction?.guildHall && build.gameThread && build.playRegionObservation && verified.templateSaveBuild);
  const output = transformEnhancementWasm(rewriteTemplateSaveWasm(input, verified.templateSaveBuild), build,
    supportedEnhancementCapabilities(build));
  const original = wasmEvidence(input)?.moduleView(), evidence = wasmEvidence(output);
  assert.ok(original && evidence);
  const module = evidence.moduleView(), decoded = evidence.decodeFunctions([]);
  const accessor = gameConnectionAccessor(original, build);
  assert.ok(accessor !== null);
  const sitesOf = (index: number) => [...decoded.find((row) => row.functionIndex === index)!.callSites]
    .flatMap(([target, sites]) => sites.map((site) => ({ ...site, target }))).sort((a, b) => a.offset - b.offset);

  const guildHall = build.travelAction.guildHall, party = build.teamApply.entries.find(({ opcode }) => opcode === 31)!;
  const areaType = guildHall.areaTypeAccessor.functionIndex;
  const appended = Array.from({ length: module.bodies.length - original.bodies.length },
    (_, at) => original.functionImportCount + original.bodies.length + at);
  // Every queue function, and the client's own functions that decide whether a command aborts.
  const kept = [...new Set([build.gameThread.drain.functionIndex, party.functionIndex, accessor,
    build.teamApply.professionTrace.sender.functionIndex, areaType, ...sitesOf(areaType).map(({ target }) => target), ...appended])];
  const peers = [...new Set(kept.flatMap(sitesOf).map(({ target }) => target))].filter((index) => !kept.includes(index));
  const indexOf = (target: number) => kept.includes(target) ? peers.length + kept.indexOf(target) : peers.indexOf(target);
  const bodies = kept.map((index) => {
    const body = module.bodies[index - module.functionImportCount]!;
    let cursor = 0; const parts: Uint8Array[] = [];
    for (const site of sitesOf(index)) {
      parts.push(body.slice(cursor, site.offset + 1), uleb(indexOf(site.target)));
      cursor = site.operandEnd;
    }
    return concat(...parts, body.slice(cursor));
  });
  const sections = splitSections(output), section = (id: number, body: Uint8Array) => encodeSection({ id, body });
  const typeOf = (index: number) => uleb(module.functionTypeIndices[index]!);
  const exported = new Map(parseExports(sectionById(sections, 7)).filter(({ kind, index }) => kind === 0 && kept.includes(index))
    .map(({ name, index }) => [name, index]));
  exported.set("frame", build.gameThread.drain.functionIndex).set("party", party.functionIndex).set("areaType", areaType);
  const capsule = concat(WASM_HEADER, section(1, sectionById(sections, 1)),
    section(2, concat(uleb(peers.length), ...peers.map((index) => concat(encodeName("peer"), encodeName(String(index)),
      Uint8Array.of(0), typeOf(index))))),
    section(3, concat(uleb(kept.length), ...kept.map(typeOf))), section(4, sectionById(sections, 4)),
    section(5, Uint8Array.of(1, 0, 128, 2)), section(6, sectionById(sections, 6)),
    section(7, concat(uleb(exported.size + 1), ...[...exported].map(([name, index]) =>
      concat(encodeName(name), Uint8Array.of(0), uleb(indexOf(index)))), encodeName("memory"), Uint8Array.of(2, 0))),
    section(10, encodeCode(bodies)));

  const dispatched: number[] = [];
  const imports = Object.fromEntries(peers.map((index) => [String(index), (...args: number[]) => {
    // The client's assertion takes an expression, a file and a line.
    if (module.types[module.functionTypeIndices[index]!]!.params.length === 3 && args[2]! > 100) throw new Error(`native assertion line ${args[2]}`);
    if (index === build.uiDispatcher!.functionIndex) dispatched.push(args[0]!);
    return 0;
  }]));
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(capsule)), { peer: imports });
  const call = (name: string, ...args: number[]) => (exports[name] as (...args: number[]) => number)(...args);
  const view = new DataView((exports.memory as WebAssembly.Memory).buffer);
  const write = (address: number, value: number) => view.setUint32(address, value, true);

  const layout = build.playRegionObservation.layout;
  const connection = staticOperands(original, accessor).at(-1)!;
  const contexts = 65536, game = 65792, character = 66048, socket = 69632, scratch = 73728;
  const connect = (open: boolean) => write(connection, open ? socket : 0);
  const load = (map: number, instanceType: number) => {
    write(character + layout.currentMapId, map); write(character + layout.currentInstanceType, instanceType);
  };
  write(layout.contextRoot, contexts); write(contexts + layout.gameContextSlot * 4, game); write(game + layout.characterContext, character);
  // The client keeps the active game context in its own static, the one its context reader loads.
  const [reader] = sitesOf(areaType);
  assert.ok(reader);
  write(staticOperands(original, reader.target)[0]!, game);
  const drains = () => { call("enhancement_profession_trace", scratch); return new Uint32Array(view.buffer, scratch, 32)[30]; };

  connect(true); load(55, 0);
  assert.equal(call("enhancement_configure_travel", scratch + 256, 1), 1);
  assert.equal(call("enhancement_command", 31, 7, 0, 0, 0), 1);
  const before = drains(); call("frame", 0, 0);
  assert.equal(drains(), before! + 1, "a connected command runs");

  connect(false);
  assert.throws(() => call("party", 7), /native assertion line/u, "the client aborts on a packet without a connection");
  assert.equal(call("enhancement_command", 31, 7, 0, 0, 0), 1);
  assert.doesNotThrow(() => call("frame", 0, 0));
  assert.equal(drains(), before! + 1, "the queued command is dropped, not sent");

  connect(true); load(898, 2);
  assert.throws(() => call("areaType"), /native assertion line/u, "the client aborts on the unloaded map");
  assert.equal(call("enhancement_guild_hall"), 1);
  assert.doesNotThrow(() => call("frame", 0, 0));
  assert.deepEqual(dispatched, [], "Guild Hall does nothing while the next map loads");
});
