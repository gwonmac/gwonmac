<!-- One skill in full: the skill, the boss to capture it from, the way there, and its other bosses. -->
<script setup lang="ts">
import { computed } from "vue";
import type { EliteRoute } from "../../../../shared/elite-planner";
import type { SkillPresentation } from "../skill-catalog";
import SkillDetails from "./SkillDetails.vue";
const props = defineProps<{
  skill: SkillPresentation; rank: number | null; route: EliteRoute; bosses: readonly EliteRoute[];
  listed: boolean; learned: boolean; disabled: boolean; canTravel: boolean; travelling: boolean;
}>();
const emit = defineEmits<{ travel: []; toggle: []; boss: [route: EliteRoute]; wiki: [page: "boss" | "skill"] }>();
const others = computed(() => props.bosses.filter((entry) => entry !== props.route));
const where = computed(() => props.route.here ? `${props.route.area} · you are here` : props.route.area);
/** The way in one sentence. Times are the walk alone; fights come on top. */
const way = computed(() => {
  const { here, location, start, minutes, outpost, easierFrom } = props.route;
  if (here) return "";
  const time = minutes === null ? "" : `about ${minutes} min on foot, plus fights`;
  if (location.capture?.from === null && time) return `${time[0]!.toUpperCase()}${time.slice(1)}, from the start of the ${location.capture.kind}.`;
  if (start) return `From ${start}${time ? `: ${time}` : ""}.`;
  return [outpost ? `Nearest outpost: ${outpost.name}.` : "", easierFrom ? `The easiest walk starts at ${easierFrom}.` : ""].filter(Boolean).join(" ");
});
</script>
<template>
  <div class="ui-scroll elite-detail">
    <p v-if="learned" class="elite-learned">Learned by this character</p>
    <SkillDetails :skill="skill" :rank="rank" />
    <div class="elite-boss">
      <strong>{{ route.location.boss }}</strong>
      <p>{{ where }}</p>
      <p v-if="way">{{ way }}</p>
      <p v-if="route.location.loop">Walks a loop. Zoom in on the map to see its path.</p>
      <p v-if="route.location.points.length > 1">Appears at one of {{ route.location.points.length }} marked spots</p>
      <p v-if="route.location.note || route.caveat" class="elite-caveat elite-note">{{ route.location.note || route.caveat }}</p>
      <p v-if="!route.location.points.length && route.location.note" class="elite-caveat">Position unknown</p>
      <div v-if="canTravel || !learned || listed" class="elite-boss-actions">
        <button v-if="canTravel" class="ui-button" data-variant="primary" :disabled="travelling" :title="`Travel to ${route.outpost!.name}`" @click="emit('travel')">Travel</button>
        <button v-if="!learned || listed" class="ui-button elite-list-button" :aria-pressed="listed" :disabled="disabled" @click="emit('toggle')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z" /></svg>{{ listed ? "On my list" : "Add to list" }}</button>
      </div>
    </div>
    <p class="elite-wiki">Open in wiki: <button class="ui-link" @click="emit('wiki', 'skill')">Skill</button> · <button class="ui-link" @click="emit('wiki', 'boss')">Boss</button></p>
    <template v-if="others.length">
      <h3 class="ui-section-heading">{{ others.length }} other {{ others.length === 1 ? "boss" : "bosses" }}</h3>
      <button v-for="entry in others" :key="entry.location.id" class="elite-place" @click="emit('boss', entry)">
        {{ entry.location.boss }}<small>{{ entry.area }}<template v-if="entry.here"> · you are here</template><template v-else-if="entry.start"> · from {{ entry.start }}<template v-if="entry.minutes !== null">, {{ entry.minutes }} min</template></template><template v-else-if="entry.outpost"> · near {{ entry.outpost.name }}</template><template v-if="entry.caveat"> · <span class="elite-caveat">{{ entry.caveat }}</span></template></small>
      </button>
    </template>
  </div>
</template>
