import { setting } from "../../shared/settings/define.js";
import { defineFeature, featureSwitch } from "../define.js";

/** Released apps stored three marker modes here: Hunt list, all matches and off. */
const missionMarkers = setting.boolean(true, {
  hub: true,
  rendererWritable: true,
  tools: true,
  label: "Mission Map markers",
  help: "Show bosses in your area that still have an elite skill for you.",
  keywords: "elite boss",
});

/**
 * The elite skill planner on the World Map and the bosses still needed on the Mission Map. Its code lives
 * with the map engine in app/features/cartography, whose game part provides this Feature's link.
 */
export default defineFeature({
  id: "eliteSkills",
  name: "Elite Skill Planner",
  summary: "Plan which elite skills to capture and see their bosses on the World Map.",
  kind: "party",
  presence: "screen",
  icon: "star",
  version: "1.0",
  settings: {
    /** The Elite Skill Planner's switch. Released apps stored it as a Maps layer. */
    eliteSkillsEnabled: featureSwitch(true, { rendererWritable: true, tools: true, keywords: "elite capture hunt boss signet" }),
    /** Whether the Mission Map shows the bosses this character still needs. */
    eliteMissionMapMarkers: {
      ...missionMarkers,
      read: (value: unknown) => value === "saved" || value === "all" ? true : value === "off" ? false : missionMarkers.read(value),
    },
  },
  region: "pve",
  uses: ["cartography"],
  tool: { id: "elite-skills", keywords: "elite capture hunt boss" },
  hub: {
    command: "elite-skills", order: 9,
    row: { detail: "Elite skills to capture, on the World Map", iconKind: "builds", action: "Adjust the planner", open: { featurePage: true } },
  },
  /** The Build Library shows where an elite skill can be captured (app/features/cartography/shared/link.ts). */
  offers: ["findElite"],
  /** A boss's nearest outpost is one click away. */
  links: { travel: ["toOutpost"] },
  shots: [],
  parts: [],
});
