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
    "features-3fffff": "c3b9059d46bf2ca61e32a1af6b8956e4bacead62473c8f71ae8dbcb2c9f34bc1",
    "features-01": "9d7d7ab511ee9754e5ab5073cee6501a90aa50aba4292958645f0b04586fd931",
    "features-e01": "307b20396a4b072c61851f837e316afb46743ac17c07d6108f57149ed643917f",
    "features-601": "9de93fdb678734a261dc1999a81010042398f6fa73d84ae8591a51373b6a8956",
    "features-200": "acefc6d5f2402aa3b051e7634119d8c17e3bfa3f56c56e5934966132e9d0c9dc",
    "features-202": "518912023c8f088aeab86ceaeebdabc32db3aca1127756cb628659032e230323",
    "features-284": "13c2636c540491a73622f253f9826c32ab5d27e89d51e2523ef8e17969d4a82c",
    "features-285": "15d5413f3e4813e65e2e782ba1e11952eb181b5c57d051a6b7edce1ea347913b",
    "features-270": "8d8f59e9aa7117b8cb27d9bcb7b9105c84a4bfa8cb36da3e25644d44b5e9addf",
    "features-2fc": "2d46cf4d22fa1ba0815620b3626117bb3aa2ce67435913e076acfe78643055e8",
    "features-c200": "58f6755d85b2f2fc55fb1de72ec32042d506c3bf6596295581ab5668b857b43d",
    "features-c204": "46d74ec3cdac11238abc78b7499c8cd60e3d5fef736c050a653274ba51494a8f",
  }),
  buildId: 0x3dc01a82,
  memoryCodeSha256: "5fc5ebe2fc2de26fa9b3b2c00077cb7afd80a34a73d0f4dacaa6b81ba43dc0ed",
});
