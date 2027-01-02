import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { allowedName } from "../../app/main/core/allowlists.js";
import { normalizeDnsName, resolveDns } from "../../app/main/core/dns.js";
import { AllowlistError, ValidationError } from "../../app/shared/errors.js";

const noFetch = async (): Promise<Response> => { throw new Error("no HTTPS query expected"); };

/** An A-record reply to the query in `init`, as a resolver sends it. */
function answer(init: RequestInit, address: string): Response {
  const query = Buffer.from(init.body as Uint8Array);
  const head = Buffer.from(query);
  head.writeUInt16BE(0x8180, 2);
  head.writeUInt16BE(1, 6);
  const record = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...address.split(".").map(Number)]);
  return new Response(new Uint8Array(Buffer.concat([head, record])));
}

describe("a proxy app that answers with stand-in addresses", () => {
  it("keeps the system answer when it is a real address", async () => {
    assert.equal(await resolveDns("file1.arenanetworks.com", noFetch, async () => "203.0.114.7"), "203.0.114.7");
  });

  it("asks for the real address over HTTPS, and the datacenter answer survives", async () => {
    for (const [standIn, real] of [["198.18.0.23", "203.0.114.7"], ["198.19.255.1", "0.0.1.2"]] as const) {
      assert.equal(
        await resolveDns("geodc.arenanetworks.com", async (_url, init) => answer(init, real), async () => standIn),
        real,
      );
    }
  });

  it("tries the second resolver, and fails rather than return the stand-in", async () => {
    const asked: string[] = [];
    const second = await resolveDns("file1.arenanetworks.com", async (url, init) => {
      asked.push(url);
      if (asked.length === 1) throw new Error("blocked");
      return answer(init, "203.0.114.7");
    }, async () => "198.18.0.23");
    assert.equal(second, "203.0.114.7");
    assert.deepEqual(asked, ["https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query"]);
    await assert.rejects(
      resolveDns("file1.arenanetworks.com", async () => new Response(null, { status: 503 }), async () => "198.18.0.23"),
      { code: "dns_failed" },
    );
  });
});

describe("dns suffix matching", () => {
  it("normalizes case and a trailing dot", () => {
    assert.equal(normalizeDnsName("File1.ArenaNetworks.com."), "file1.arenanetworks.com");
  });

  it("matches whole suffix labels only", () => {
    assert.equal(allowedName("file1.arenanetworks.com"), true);
    assert.equal(allowedName("arenanetworks.com.evil.example"), false);
    assert.equal(allowedName("notarenanetworks.com"), false);
    assert.equal(allowedName("xarenanetworks.com"), false);
    assert.equal(allowedName(""), false);
  });

  it("rejects IP literals passed as DNS names", async () => {
    await assert.rejects(() => resolveDns("8.8.8.8", noFetch), ValidationError);
    await assert.rejects(() => resolveDns("169.254.169.254", noFetch), ValidationError);
  });

  it("rejects names outside the allowlist without contacting the network", async () => {
    await assert.rejects(() => resolveDns("evil.example", noFetch), AllowlistError);
  });
});
