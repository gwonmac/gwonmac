// The recorder prepares its folder once per session. A fault in that moment (the folder cannot
// be made yet) used to stay cached, so the whole session wrote no diagnostics at all.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const userData = await mkdtemp(path.join(tmpdir(), "gwonmac-recorder-"));
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, next) {
  return specifier === "electron" ? { format: "module", shortCircuit: true,
    url: "data:text/javascript,export const app = { getPath: () => " + encodeURIComponent(${JSON.stringify(JSON.stringify(userData))}) + " };" }
    : next(specifier, context);
}`)}`);
const { FlightRecorder } = await import("../../app/main/diagnostics/flight-recorder.ts");

test("diagnostics record again after their folder could not be prepared", async () => {
  const folder = path.join(userData, "diagnostics");
  const event = { k: "protocol.gameFontRefused", reason: "unsupported" } as const;
  try {
    await writeFile(folder, "in the way");
    const recorder = new FlightRecorder();
    recorder.record(event);
    await recorder.flush();
    await rm(folder);
    recorder.record(event);
    await recorder.flush();
    assert.equal((await readdir(folder)).length, 1);
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});
