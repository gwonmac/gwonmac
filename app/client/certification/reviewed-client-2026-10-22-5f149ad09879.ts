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
    "features-3fffff": "784078edc038f213be465eca954c090dd495fbd0e231a347a41771e6bd4f47a2",
    "features-01": "36ea8fcc42b6ba035151b3a02599f5fedec5f0360b0cec258b281c992d9475bb",
    "features-e01": "065aca8388f49aae4cd8b9c4c90ef387023475d559e14453ad9007fb8381b609",
    "features-601": "140065bf8749e730878a7d6be08beeb67666bfcf036c470e1e86a5e74050b913",
    "features-200": "7b0526294c165ba1262ffa41c28218e5672a8aa7dda3d9765032c2bafa92f508",
    "features-202": "2609e2b61e916aff203149e35af934a8ce07eb5d7b9a5dc22a22afacd448c901",
    "features-284": "6a16831d2200416fa6834a0b259e73968b18768289d8ed695b3dcd71fc5c50df",
    "features-285": "e9816c1cd30397e2aaa48252ed0225e9a86c8e4bfc51e3d4375bfd611d3e269e",
    "features-270": "d2ab7204313ac993293d29f6873579749352ce9f38af4d166145e50fb8d02893",
    "features-2fc": "fb7d959b0b9f6db08604a607ebce902cb2c534b436d360affabd8387d6e17cbc",
    "features-c200": "43ad1b966eb17470b379b951f387bce4e3e0b3fcb6c929a6ba2b2b28ba9e740f",
    "features-c204": "0d3fdb11df87c506d894fa9522ab0f8a26d9f27e182e54538d4f255f9791f79f",
  }),
  buildId: 0x3dc01a82,
  memoryCodeSha256: "5fc5ebe2fc2de26fa9b3b2c00077cb7afd80a34a73d0f4dacaa6b81ba43dc0ed",
});
