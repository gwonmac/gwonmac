<!-- The class filter: a button that shows the chosen classes, and the list of all ten behind it. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { PROFESSIONS } from "../../../../shared/builds/heroes";
import { professionPresentation } from "../../../../shared/profession-assets";
import type { Profession } from "../../../../shared/builds/library";
const props = defineProps<{ selected: readonly Profession[]; mine: readonly Profession[]; disabled: boolean }>();
const emit = defineEmits<{ custom: [values: readonly Profession[]]; mine: []; all: [] }>();
const open = ref(false);
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const professions = Object.entries(PROFESSIONS).map(([code, facts]) => ({ code: code as Profession, name: facts.name, icon: professionPresentation(facts.id)!.icon }));
const chosen = computed(() => professions.filter((entry) => props.selected.includes(entry.code)));
const label = computed(() => chosen.value.length === professions.length ? "All classes"
  : chosen.value.length === 0 ? "No class" : chosen.value.length > 3 ? `${chosen.value.length} classes` : "");
function toggle(code: Profession) {
  emit("custom", props.selected.includes(code) ? props.selected.filter((value) => value !== code) : [...props.selected, code]);
}
/** Escape's innermost level: true when it closed the list. */
function close(): boolean {
  if (!open.value) return false;
  open.value = false;
  trigger.value?.focus({ preventScroll: true });
  return true;
}
const outside = (event: PointerEvent) => { if (!(event.target instanceof Node && root.value?.contains(event.target))) open.value = false; };
onMounted(() => window.addEventListener("pointerdown", outside, true));
onBeforeUnmount(() => window.removeEventListener("pointerdown", outside, true));
defineExpose({ close });
</script>
<template>
  <div ref="root" class="elite-class-filter">
    <button ref="trigger" class="ui-button elite-class-button" :disabled="disabled" aria-controls="elite-class-list" :aria-expanded="open"
      :aria-label="`Classes: ${label || chosen.map(entry => entry.name).join(', ')}`" @click="open = !open">
      <template v-if="label">{{ label }}</template>
      <img v-for="entry in label ? [] : chosen" :key="entry.code" :src="entry.icon" :title="entry.name" alt="" draggable="false">
      <svg class="elite-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
    </button>
    <div v-if="open" id="elite-class-list" class="ui-frame elite-class-list" role="group" aria-label="Classes">
      <div class="elite-class-grid">
        <button v-for="entry in professions" :key="entry.code" :aria-pressed="selected.includes(entry.code)" @click="toggle(entry.code)">
          <img :src="entry.icon" alt="" draggable="false">{{ entry.name }}
        </button>
      </div>
      <div class="elite-class-quick">
        <button class="ui-link" :disabled="!mine.length" @click="emit('mine')">My classes</button>
        <button class="ui-link" @click="emit('all')">All classes</button>
      </div>
    </div>
  </div>
</template>
