/**
 * Reviewed facts for one ArenaNet client generation: the October 22, 2026
 * client as ArenaNet rebuilt it the same day. Only two constant getters, one
 * initialized-data block and the build ID changed, so every reviewed fact
 * carries over and this file states only what is this client's own.
 */
import type { RelinkedGeneration } from "./reviewed-facts.js";

export const OCTOBER_22_REBUILD_FACTS: RelinkedGeneration = Object.freeze({
  id: "2026-10-22-5f149ad09879",
  relinkOf: "2026-10-22-ce3192033b14",
  sha256: "f5a3c6aa1ccc2613e3593dc3e4a188c2313f8134d2262f2173dae608fb5ee82f",
  outputSha256: Object.freeze({
    "features-3fffff": "c56f40f8abe45e698d296f9027786eaff1eb1fc449549f4d1f523b1275ef0939",
    "features-01": "c4cf58afa82b64a01acaebfaf244444f18e34835c224ea24982b6d455ca94176",
    "features-e01": "c05849a7197f95329b31955318348d3bb998884dc75f495308cdc8b9aaae652d",
    "features-601": "000a9e1c2c25da4d5eb821822f659853a52e426c4505466ad782c55e9332a8e5",
    "features-200": "59b94b7ef0df3d92a35b4a5a5372256259ab480d555ef917e4c274123bb9cec9",
    "features-202": "2d01d32b1e3acd1141a6292d669b3a423b0b0af6f2c46696aee233eff5fb8bfe",
    "features-284": "000c521f4e4a5a5fa4042b6d2ceb263e28a5f7ef4bf1f3aa7cb661644d614b63",
    "features-285": "0af3f11f97c32ce2ebc76aaeaa1dbfce4bad598da8920f2493abfe1c454c8556",
    "features-270": "06feabffe2924c7369969b4a6c322c46a8aaab1224b0c2ad170b279794c3303e",
    "features-2fc": "ff91cf7f0bc51caad124b79af4014e102ce15c7dcb3d0caaf460a991c40f8724",
    "features-c200": "893fc1aa72b576ee1fac302cbf0277cad618f48d6347d5f1056c812a62157d44",
    "features-c204": "0c7f53abd1477e4bb9ba0d4937cf1783e43c2444dda4bbdbf6942b9786026548",
  }),
  buildId: 0x3dc01a82,
  memoryCodeSha256: "5fc5ebe2fc2de26fa9b3b2c00077cb7afd80a34a73d0f4dacaa6b81ba43dc0ed",
});
