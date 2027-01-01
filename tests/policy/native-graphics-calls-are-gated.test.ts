/**
 * A native graphics call inside a suspended client frame aborts the game. `nativeGraphicsCall`
 * (app/renderer/client-frame.ts) is the one way to such an export and refuses there. This test
 * keeps every other module from reading one directly. Game commands need no such test: their
 * mailbox cannot be built without a `CommandGate` (enhancement-command-gate.ts).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/** Exports that may be read directly: counters and state, and two calls that draw nothing. */
const READS = new Set([
  "gwonmac_compass_ranges_serial", "gwonmac_compass_ranges_area", "gwonmac_compass_terrain_${name}",
  "gwonmac_${name}_graphics_serial", "gwonmac_hud_${name}",
  // Hit test over the client's frame tree, and a click the client reads with its next input.
  "gwonmac_map_pointer_within", "gwonmac_double_click",
]);

test("only the gate reads a native graphics export", () => {
  const sources = ["app/renderer", "app/features"].flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts")).map((name) => path.join(root, name)));
  const seen = new Set<string>();
  const direct = sources.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/(nativeGraphicsCall\(\s*\w+,\s*["'`])?(\bgwonmac_[\w${}]+)/gu)]
    .flatMap(([, gated, name = ""]) => {
      // `gwonmac_${surface}_graphics` only starts a counter's name; it is not an export.
      if (gated || name === "gwonmac_${surface}_graphics" || name === "gwonmac_compass_ranges") return [];
      if (READS.has(name)) { seen.add(name); return []; }
      return [`${file}: ${name}`];
    }));
  assert.deepEqual(direct, [], "read it with nativeGraphicsCall, or add it to READS with the reason");
  assert.deepEqual([...READS].filter((name) => !seen.has(name)), [], "READS names exports that nobody reads");
});
