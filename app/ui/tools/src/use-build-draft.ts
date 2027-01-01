import {
  computed,
  ref,
  shallowRef,
  watch,
  type Ref,
} from "vue";
import {
  skillBarOf,
  SKILL_SLOTS,
  type Attribute,
  type AttributeRank,
  type Profession,
  type SkillId,
} from "../../../shared/builds/library";
import {
  resolveSkillPlacement,
  withAttributeRank,
  type SkillPlacementResolution,
} from "../../../shared/builds/authoring";
import { decodeSkillTemplate } from "../../../shared/builds/skill-template";
import type { Build } from "./model";
import type { SkillCatalogue } from "./skill-catalog";
import { authoredFields } from "./library-drafts";
import type { LibraryController } from "./use-library";

export type AuthoringContext = "standalone" | "player" | "hero";

const clone = (build: Build): Build => structuredClone(build);
const authoredJSON = (build: Build): string => JSON.stringify(authoredFields(build));

/**
 * One editing transaction for one build. This is renderer orchestration only:
 * validation, attribute costs, codecs, and the library mutation remain pure
 * shared/controller operations. Unsaved changes outlive the window (library-drafts.ts): opening the
 * build again shows them, still unsaved. Saving or discarding them ends that.
 */
export function useBuildDraft(
  saved: Ref<Build>,
  controller: LibraryController,
  context: Ref<AuthoringContext>,
) {
  const draft = shallowRef(controller.drafts.build(saved.value) ?? clone(saved.value));
  const activeSlot = ref<number | null>(null);
  const commitPending = ref(false);
  const rebindTeams = ref<string[]>([]);

  watch(
    () => saved.value.id,
    () => {
      reset();
      draft.value = controller.drafts.build(saved.value) ?? draft.value;
    },
  );
  watch(
    () => authoredJSON(saved.value),
    (next, previous) => {
      if (next !== previous && authoredJSON(draft.value) === previous) reset();
    },
  );

  const dirty = computed(() => authoredJSON(draft.value) !== authoredJSON(saved.value));
  // Synchronous, so the last key press before a quit is kept too. While another build is being
  // opened, the draft still belongs to the one before.
  watch([draft, saved], () => {
    if (draft.value.id !== saved.value.id) return;
    const { id } = draft.value;
    if (dirty.value) controller.drafts.keep({ id, build: draft.value });
    else controller.drafts.forget(id);
  }, { flush: "sync" });
  const verdict = computed(() => controller.validate(draft.value, context.value));
  const usage = computed(() => controller.usage(saved.value.id));
  const valid = computed(() => verdict.value.valid);

  function replace(update: Partial<Build>): void {
    draft.value = { ...draft.value, ...update };
  }

  function reset(): void {
    draft.value = clone(saved.value);
    activeSlot.value = null;
    commitPending.value = false;
    rebindTeams.value = [];
  }

  function setName(name: string): void {
    replace({ name });
  }

  function setNotes(notes: string): void {
    replace({ notes });
  }

  function setTags(tags: readonly string[]): void {
    replace({ tags });
  }

  function setPrimary(primary: Profession): void {
    const [previous, secondary] = draft.value.professions;
    replace({
      professions: [
        primary,
        secondary === primary ? previous : secondary,
      ],
    });
  }

  function setSecondary(secondary: Profession | null): void {
    replace({ professions: [draft.value.professions[0], secondary] });
  }

  function setRank(attribute: Attribute, rank: AttributeRank): void {
    replace({
      attributes: withAttributeRank(draft.value.attributes, attribute, rank),
    });
  }

  function setSkill(slot: number, skill: SkillId | null): void {
    if (slot < 0 || slot >= 8) return;
    replace({
      skills: skillBarOf((position) =>
        position === slot ? skill : draft.value.skills[position],
      ),
    });
  }

  /**
   * Put one catalogue skill into a specific slot without ever creating the two
   * invalid bar states the picker can prevent itself: a duplicate skill or a
   * second elite. Click, double-click, and drag all come through this function
   * so their behavior cannot drift.
   */
  function previewSkillPlacement(
    slot: number,
    skill: SkillId,
    catalogue: SkillCatalogue,
  ): SkillPlacementResolution {
    const target = SKILL_SLOTS[slot];
    if (target === undefined) {
      throw new RangeError(`Skill slot ${slot} is outside the eight-slot bar.`);
    }
    return resolveSkillPlacement(
      draft.value.skills,
      target,
      skill,
      (id) => catalogue.has(id) ? catalogue.get(id) : null,
    );
  }

  function placeSkill(
    slot: number,
    skill: SkillId,
    catalogue: SkillCatalogue,
  ): SkillPlacementResolution {
    const resolution = previewSkillPlacement(slot, skill, catalogue);
    if (resolution.outcome === "place" || resolution.outcome === "replace-elite") {
      replace({ skills: resolution.skills });
      activeSlot.value = resolution.target;
    }
    return resolution;
  }

  function moveSkill(from: number, to: number): void {
    if (from === to || from < 0 || from >= 8 || to < 0 || to >= 8) return;
    // Reordering changes the length twice, so it happens on a plain array and
    // comes back through the tuple constructor rather than being asserted into
    // one. The splices cancel out; `skillBarOf` is what proves it.
    const reordered = [...draft.value.skills];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved ?? null);
    replace({ skills: skillBarOf((position) => reordered[position] ?? null) });
    activeSlot.value = to;
  }

  function adaptFromCode(code: string): boolean {
    const decoded = decodeSkillTemplate(code.trim());
    if (!decoded) return false;
    replace(decoded);
    activeSlot.value = null;
    return true;
  }

  async function requestSave(): Promise<boolean> {
    if (!dirty.value || !valid.value || !draft.value.name.trim()) return false;
    if (usage.value.length > 1) {
      rebindTeams.value = usage.value[0] ? [usage.value[0].id] : [];
      commitPending.value = true;
      return false;
    }
    return commit("all");
  }

  async function commit(
    mode: "all" | "fork",
    teams: readonly string[] = rebindTeams.value,
  ): Promise<boolean> {
    if (!valid.value || !draft.value.name.trim()) return false;
    const source = saved.value.id;
    const changed = await controller.saveBuildDraft(
      source,
      authoredFields({ ...draft.value, name: draft.value.name.trim() }),
      mode,
      teams,
    );
    if (changed) {
      commitPending.value = false;
      // A fork took the changes along; the source build has none left.
      controller.drafts.forget(source);
    }
    return changed;
  }

  function toggleRebind(teamId: string): void {
    rebindTeams.value = rebindTeams.value.includes(teamId)
      ? rebindTeams.value.filter((id) => id !== teamId)
      : [...rebindTeams.value, teamId];
  }

  return {
    draft,
    dirty,
    valid,
    verdict,
    usage,
    context,
    activeSlot,
    commitPending,
    rebindTeams,
    replace,
    reset,
    setName,
    setNotes,
    setTags,
    setPrimary,
    setSecondary,
    setRank,
    setSkill,
    previewSkillPlacement,
    placeSkill,
    moveSkill,
    adaptFromCode,
    requestSave,
    commit,
    toggleRebind,
  };
}

export type BuildDraftController = ReturnType<typeof useBuildDraft>;
