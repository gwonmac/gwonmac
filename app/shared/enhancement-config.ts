/**
 * The positional companion-config ABI. `ENHANCEMENT_CONFIG_FIELDS` is the only
 * source of truth for field names, order, owners, word counts and capability
 * activation. A new word is one name in that list and one in the kernel's
 * `Layout`; every layout type below derives from it.
 */
const layout = <const Owner extends string, const Key extends string>(
  owner: Owner, ...keys: readonly Key[]
) => keys.map((key) => ({ source: "layout" as const, owner, key }));
const dispatcher = <const Owner extends string, const Key extends string>(
  owner: Owner, ...keys: readonly Key[]
) => keys.map((key) => ({ source: "dispatcher" as const, owner, key }));
const dirty = <const Source extends string, const Owner extends string>(
  source: Source, owner: Owner, length: number,
) => Array.from({ length }, (_, index) => ({ source, owner, index }));

/**
 * Every config word in kernel order (`Layout` in `kernels/companion/abi.rs`).
 * Append only: a word's position reaches the pinned output hashes.
 */
export const ENHANCEMENT_CONFIG_FIELDS = Object.freeze([
  ...layout("play-region", "contextRoot"),
  ...layout("observation", "agentArray"),
  ...layout("target", "manualTargetAgentId", "automaticTargetAgentId"),
  ...layout("play-region",
    "gameContextSlot", "characterContext", "mapId", "isExplorable", "currentMapId",
    "currentInstanceType", "playerNumber",
  ),
  ...layout("observation", "agentId"),
  ...layout("observation", "agentX", "agentY", "agentType"),
  ...layout("observation", "agentPlayerNumber", "agentModelType"),
  ...layout("cursor",
    "cursorActiveArt", "cursorSoftwareModel", "cursorShowCount", "cursorColorBuffer",
    "cursorArtHotspot", "cursorArtTexture", "cursorHandleKey", "cursorHandleObject",
    "cursorViewTexture", "cursorTextureType", "cursorTextureWidth", "cursorTextureHeight",
  ),
  ...layout("party",
    "partyContext", "playerParty", "partyHeroes", "heroMemberStride", "heroAgentId",
    "heroOwnerPlayerId", "heroId", "heroLevel", "partyPlayers", "partyHenchmen", "partyFlag",
    "accountContextSlot", "accountUnlockedSkills",
  ),
  ...layout("observation", "worldContext"),
  ...layout("party",
    "worldHeroFlags", "heroFlagStride", "flagHeroId", "flagAgentId", "flagBehavior",
    "worldHeroInfo", "heroInfoStride", "infoHeroId", "infoAgentId", "infoLevel", "infoPrimary",
    "infoSecondary", "infoAppearanceBitmap",
  ),
  ...layout("player-skillbar",
    "worldSkillbars", "skillbarStride", "skillbarAgentId", "skillbarSkills", "skillSlotStride",
  ),
  ...layout("party-skillbar", "skillSlotId", "skillbarDisabled"),
  ...layout("party",
    "worldAttributes", "attributeStride", "attributeAgentId", "attributeEntries",
    "attributeEntryStride", "attributeEntryId", "attributeEntryRank",
  ),
  ...layout("play-region", "areaInfo", "areaInfoCount", "areaInfoStride", "areaInfoFlags"),
  ...layout("party", "worldProfessionStates", "professionStateStride", "worldCharacterSkills"),
  ...layout("storage",
    "worldPlayers", "playerRecordStride", "playerRecordAgentId", "playerRecordAccessFlags",
    "playerRecordNumber", "areaInfoType",
  ),
  ...layout("skill-slots",
    "frameArray", "frameCount", "frameBytes", "frameChildOffsetId", "frameId",
    "framePositionFlags", "frameViewportWidth", "frameViewportHeight", "frameScreenLeft",
    "frameScreenBottom", "frameScreenRight", "frameScreenTop", "frameRelation", "frameState",
  ),
  ...layout("skill-cooldown", "skillSlotRecharge"),
  ...layout("travel", "worldUnlockedMaps"),
  ...layout("play-region", "characterUuid"),
  ...layout("character-list",
    "characterArrayPointer", "characterArrayCount", "selectedCharacterName",
  ),
  ...layout("travel", "guildContextSlot", "guildHallKey"),
  ...dispatcher("party", "playerChatMessage", "hideHeroPanelMessage", "showHeroPanelMessage"),
  ...dirty("party-dirty", "party", 10),
  // Append every effect word so all existing config positions remain stable.
  ...layout("player-effects",
    "worldPartyEffects", "agentEffectsStride", "agentEffectsAgentId", "agentEffectsEffects",
    "effectStride", "effectSkillId", "effectAttributeLevel", "effectId",
    "effectMaintainerAgentId", "effectDuration", "effectTimestamp",
  ),
  ...dirty("effect-dirty", "player-effects", 4),
  ...layout("progress",
    "worldMissionsCompleted", "worldMissionsBonus", "worldMissionsCompletedHm",
    "worldMissionsBonusHm", "worldVanquishedAreas", "worldTitles", "titleStride", "titleProps",
    "titlePoints", "areaInfoThumbnail", "areaInfoX", "areaInfoY", "areaInfoName",
    "areaInfoIcon",
  ),
  // The active quest's record, optional within progress observation. questMarker
  // is the marker's x; its y follows (f32 each, +inf without a marker).
  ...layout("quest",
    "worldActiveQuestId", "worldQuestLog", "questStride", "questMarker", "questMapTo",
  ),
  // Whose cursor is active and which element is under the mouse. All zero when
  // the build has no proof for them; the kernel then shows the active cursor.
  ...layout("cursor",
    "cursorOwner", "cursorHovered", "cursorButtons", "cursorDefaultArt",
    "cursorElementSlot", "cursorArtPending",
  ),
]);

type ConfigField = (typeof ENHANCEMENT_CONFIG_FIELDS)[number];
type LayoutField = Extract<ConfigField, { source: "layout" }>;
type LayoutOf<Owner extends LayoutField["owner"]> = Record<Extract<LayoutField, { owner: Owner }>["key"], number>;

export type EnhancementConfigOwner = ConfigField["owner"];
export type EnhancementLayout = LayoutOf<LayoutField["owner"]>;
export type EnhancementPlayRegionLayout = LayoutOf<"play-region">;
export type EnhancementObservationBaseLayout = LayoutOf<"play-region" | "observation">;
export type EnhancementTargetLayout = LayoutOf<"target">;
export type EnhancementCursorLayout = LayoutOf<"cursor">;
export type EnhancementStorageLayout = LayoutOf<"storage">;
export type EnhancementTravelLayout = LayoutOf<"travel">;
export type EnhancementProgressLayout = LayoutOf<"progress">;
export type EnhancementQuestLayout = LayoutOf<"quest">;
export type EnhancementSkillSlotGeometryLayout = LayoutOf<"skill-slots">;
export type EnhancementSkillCooldownLayout = LayoutOf<"skill-cooldown">;
export type EnhancementCharacterListLayout = LayoutOf<"character-list">;
export type EnhancementPlayerEffectLayout = LayoutOf<"player-effects">;
export type EnhancementPlayerSkillbarLayout = LayoutOf<"player-skillbar">;
export type EnhancementPartySkillbarLayout = LayoutOf<"party-skillbar">;
export type EnhancementPartyLayout = LayoutOf<"party">;

export const ENHANCEMENT_LAYOUT_FIELDS = Object.freeze(
  ENHANCEMENT_CONFIG_FIELDS.flatMap((field) => field.source === "layout" ? [field.key] : []),
) as readonly (keyof EnhancementLayout)[];

export const ENHANCEMENT_LAYOUT_WORD_COUNT = ENHANCEMENT_LAYOUT_FIELDS.length;
export const ENHANCEMENT_PARTY_DIRTY_MESSAGE_COUNT = ENHANCEMENT_CONFIG_FIELDS
  .filter((field) => field.source === "party-dirty").length;
export const ENHANCEMENT_EFFECT_DIRTY_MESSAGE_COUNT = ENHANCEMENT_CONFIG_FIELDS
  .filter((field) => field.source === "effect-dirty").length;
export const ENHANCEMENT_DISPATCHER_CONFIG_START = ENHANCEMENT_CONFIG_FIELDS
  .findIndex((field) => field.source === "dispatcher");
export const ENHANCEMENT_PARTY_DIRTY_CONFIG_START = ENHANCEMENT_CONFIG_FIELDS
  .findIndex((field) => field.source === "party-dirty");
export const ENHANCEMENT_EFFECT_DIRTY_CONFIG_START = ENHANCEMENT_CONFIG_FIELDS
  .findIndex((field) => field.source === "effect-dirty");
export const ENHANCEMENT_CONFIG_WORD_COUNT = ENHANCEMENT_CONFIG_FIELDS.length;
