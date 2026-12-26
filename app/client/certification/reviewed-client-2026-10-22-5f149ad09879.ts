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
    "features-3fffff": "6c7e9d2b6d50d6ebef390dd2fde4fd5ede33f020c622829e8ca92fc638275a62",
    "features-01": "21379c6000c2523e7051553ddf451f9d0e61db2838f863213c8dd8c13752f2b5",
    "features-e01": "d6389e76ffa256228f48b6bb6c495b5ea65b5e659c341398c4718e82936c7c8a",
    "features-601": "c43b5927895bc13f34f4873cd7450b2c05a4ebfc3deaba445f6ef0431715e049",
    "features-200": "c39f1dc6c5a3e9cc9c9df159755f6979537814c4732adcb0d4a5b835294ec436",
    "features-202": "a5e8e3c684c1dad9c85ee9be3c8dd0a99121f2d3158e1649750362a7072c5922",
    "features-284": "89e523946df919e45cbcd6b738887a3b43e9c1aa29cd8d379c97696e4449c487",
    "features-285": "ece2376f6d55f84bb3d7b45f44ea8f59fe88ada40242fe024075c91cd6182e5d",
    "features-270": "7826fe7790b1cb14e2c5b01aaf3e38a3fe85511695ccbc396e9296856328d43b",
    "features-2fc": "458a4f5df5884f18314f0aed2272629d2628c020e501db09cc5a429669180e14",
    "features-c200": "f7692ad37d31846184580f72800e8512ff9e2419c50be8504df432e698b8729a",
    "features-c204": "18f22131e6bf63d9e963bf94278734dd696bc960205a9273726d8665b40ca7c5",
  }),
  buildId: 0x3dc01a82,
  memoryCodeSha256: "5fc5ebe2fc2de26fa9b3b2c00077cb7afd80a34a73d0f4dacaa6b81ba43dc0ed",
});
