<!-- One skill in a planner list: what it is, who has it, what to know first, and the star for My list. -->
<script setup lang="ts">
import type { EliteRoute } from "../../../../shared/elite-planner";
import type { SkillPresentation } from "../skill-catalog";
defineProps<{ skill: SkillPresentation; route: EliteRoute; minutes: number | null; listed: boolean; learned: boolean; disabled: boolean; needs?: string }>();
const emit = defineEmits<{ select: [event: MouseEvent]; toggle: []; hover: [over: boolean] }>();
</script>
<template>
  <div class="elite-row" :data-learned="learned || undefined" @pointerenter="emit('hover', true)" @pointerleave="emit('hover', false)">
    <button class="elite-row-main" :data-skill-id="skill.id" @click="emit('select', $event)">
      <span class="ui-slot elite-skill-icon" :data-profession="skill.profession" data-elite><img v-if="skill.iconUrl" :src="skill.iconUrl" alt="" draggable="false"><span v-else aria-hidden="true">{{ skill.name.slice(0, 1) }}</span></span>
      <span class="elite-row-text">
        <strong>{{ skill.name }}</strong>
        <small><template v-if="learned"><span class="elite-learned">Learned</span> · </template>{{ route.location.boss }}<template v-if="!learned && minutes !== null"> · {{ minutes }} min</template><template v-if="!learned && (needs || route.caveat)"> · <span class="elite-caveat">{{ needs || route.caveat }}</span></template></small>
      </span>
    </button>
    <button v-if="!learned || listed" class="elite-star" :aria-pressed="listed" :disabled="disabled" :aria-label="`My list: ${skill.name}`"
      :title="listed ? 'Remove from my list' : 'Add to my list'" @click="emit('toggle')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z" /></svg></button>
  </div>
</template>
