/**
 * Owns which web pages the official client may open in the player's browser.
 * The game asks for its wiki, help, store and account pages by full address;
 * the address comes from the renderer, so main checks it here. An address can
 * carry a sign-in token (the account page does), so it is never logged and
 * never part of an error.
 */
const GAME_WEB_DOMAINS = ["guildwars.com", "guildwars2.com", "arena.net"] as const;

const MAX_ADDRESS_LENGTH = 4096;

export function parseGameWebLink(value: unknown): string {
  if (typeof value === "string" && value.length <= MAX_ADDRESS_LENGTH && URL.canParse(value)) {
    const url = new URL(value);
    const web = url.protocol === "https:" || url.protocol === "http:";
    const known = GAME_WEB_DOMAINS.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`))
      || (url.hostname === "discord.gg" && url.pathname === "/guildwars");
    if (web && known && !url.username && !url.password && !url.port) return url.href;
  }
  throw new Error("game web link is not allowed");
}
