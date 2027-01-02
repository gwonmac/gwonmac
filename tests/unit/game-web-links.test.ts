import assert from "node:assert/strict";
import test from "node:test";
import { parseGameWebLink } from "../../app/shared/game-web-links.js";

test("the pages the official client asks for open unchanged", () => {
  for (const address of [
    "http://wiki.guildwars.com/wiki/Eye_For_Profit",
    "http://de.wiki.guildwars.com/wiki/Hauptseite",
    "https://help.guildwars.com/hc/en-us/articles/360001804087",
    "https://account.arena.net/login?token=abc&client_id=gw1_game",
    "http://hom.guildwars2.com/",
    "https://discord.gg/guildwars",
  ]) assert.equal(parseGameWebLink(address), address);
});

test("anything else is refused, and the refusal does not repeat the address", () => {
  for (const address of [
    "https://evil.example/wiki.guildwars.com",
    "https://notguildwars.com/",
    "https://guildwars.com.evil.example/",
    "https://wiki.guildwars.com@evil.example/",
    "https://user:secret@wiki.guildwars.com/",
    "https://wiki.guildwars.com:8443/",
    "https://discord.gg/other",
    "file:///Applications/Calculator.app",
    "steam://run/1",
    "javascript:alert(1)",
    "wiki.guildwars.com",
    `https://wiki.guildwars.com/${"a".repeat(5000)}`,
    null,
  ]) {
    assert.throws(() => parseGameWebLink(address), (error: Error) => error.message === "game web link is not allowed");
  }
});
