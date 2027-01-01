/**
 * Vault Pages in the game host. The button and the grid are its certified stage, inside the
 * client's own storage window; this part only turns that stage on while resolve has Vault Pages
 * on. A storage window that is already open keeps its button until it closes.
 *
 * The line is written by hand because the switch goes to a certified export, which the blocks do
 * not carry; it checks the export and hands the rest to the feature's `featurePart`.
 */
import { featurePart, type ToolsCompanionPart } from "../../renderer/tools-companion-part.js";

export default {
  id: "vaultPages",
  prepare(input) {
    if (!input.capabilities.vaultPages) return {};
    const configure = input.exports.enhancement_configure_vault_pages;
    if (typeof configure !== "function") {
      throw new Error("the Vault Pages profile derived a module with no switch");
    }
    return featurePart("vaultPages", () => {
      configure(1);
      return { stop() { configure(0); } };
    }).prepare(input);
  },
} satisfies ToolsCompanionPart;
