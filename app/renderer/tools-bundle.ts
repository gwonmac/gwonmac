/**
 * Loads the Vue Tools bundle for a Tools-capable renderer; Core never imports this module. The path is
 * relative to this file, so a Feature that moves to another folder still finds the bundle.
 */
import type { EmbeddedToolsBundle } from "../shared/tools-bundle-contracts.js";

export function loadToolsBundle(): Promise<EmbeddedToolsBundle<HTMLElement>> {
  // A build artifact: the specifier goes through a variable so the compiler does not resolve it.
  const specifier = "./tools/tools-app.js";
  return import(specifier);
}
