import { defineFeature, featureSwitch } from "../define.js";

export default defineFeature({
  id: "vaultPages",
  name: "Vault Pages",
  summary: "See every page of your storage at once. Expand and Collapse are buttons in the storage window.",
  kind: "inventory",
  presence: "action",
  icon: "layout-grid",
  version: "1.0",
  settings: {
    /** Add the Expand button to storage windows that open while this is on. */
    vaultPagesEnabled: featureSwitch(false, { tools: true }),
  },
  region: "non-pvp",
  uses: ["vaultPages"],
  tool: { id: "vault-pages", keywords: "xunlai chest bank storage expand collapse panes" },
  shots: [],
  parts: ["game"],
});
