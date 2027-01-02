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
    "features-3fffff": "f0bdcd1e67d5a8dc08641800efd2e7c94e0a6ada00f42ec4b5c3d305f8f0e03c",
    "features-01": "cbd5701fdc529fe712ed0205527cca5d354688e10a5047d18469022e6be5b04b",
    "features-e01": "aad466317a3643bae6b25ab21e42c4b51b4305343008ac98f214a27cd7651ac9",
    "features-601": "f4197dd156e8d1154f9e7350fafa0a715919473ff30f270dc3840a8de2fdb658",
    "features-200": "f6d06f9fbd63485b00e8a9ee1063c0c8cad642b33311a28e9d90a8a22d81edf0",
    "features-202": "2e2ee97b3cfc3d8d8a00ea67c984a6fb7de0bca0b0455c8d5b31f4a0ce883a25",
    "features-284": "70a4506a7e109c96c418e986fbdb9860e8d761d5ffa484c628cbc203e5bddbfe",
    "features-285": "7dc666bd91aad335e5bd178ad1ce1d571ba9c9a3ce4b074a52a9dd1da1dbdaba",
    "features-270": "5899304cea59e6ba930989d1df90151f9185f5cde615d1ad02bdbc3965a27ebf",
    "features-2fc": "7db1b44cd1fdc4975c019d0e8ab283d2c2117f13d1d4483d824b95ab18e92d0b",
    "features-c200": "4f55223e886ae575118334c5f462ba2839509a76e18256b679c21dd788f1a422",
    "features-c204": "e87d5e20c3a99eb2320ada7872fdfc7da1abb63d7858802fa58c2979d6874fde",
  }),
  buildId: 0x3dc01a82,
  memoryCodeSha256: "5fc5ebe2fc2de26fa9b3b2c00077cb7afd80a34a73d0f4dacaa6b81ba43dc0ed",
});
