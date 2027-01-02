<!-- The elite skill planner: find the skills this character still needs, keep a list, and go and capture them. The host draws the chosen markers natively. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { EliteMapView } from "../../../shared/elite-map";
import type { EliteMapHit, EliteMarkerScene, EliteSceneMarker } from "../../../shared/elite-map-scene";
import { ELITE_LOCATIONS } from "../../../shared/elite-locations";
import { eliteContinent, eliteLearned, type EliteLearnedFilter, type EliteLocation, type EliteViewPreferences } from "../../../shared/elite-skills";
import { createEliteRoutes, eliteStops, type EliteRoute, type EliteStop } from "../../../shared/elite-planner";
import type { UnlockedOutpost } from "../../../shared/game-progress";
import { liveParty, unavailableParty } from "../../../shared/builds/live-party";
import { PROFESSIONS } from "../../../shared/builds/heroes";
import { attributeLabel } from "../../../shared/builds/presentation";
import { skillId, type Profession } from "../../../shared/builds/library";
import { SEARCH_GLYPH } from "../../../shared/ui/hub-search";
import type { SkillCatalogue, SkillPresentation } from "./skill-catalog";
import { useEliteTracking, type EliteTrackingHost } from "./use-elite-tracking";
import { useNotice } from "./use-notice";
import EliteClasses from "./components/EliteClasses.vue";
import EliteRow from "./components/EliteRow.vue";
import EliteDetail from "./components/EliteDetail.vue";
import "./styles/elite-skills.css";
const props = defineProps<{
  view: EliteMapView; catalogue: SkillCatalogue; catalogueVersion: number;
  catalogueProblem: string; trackingHost: EliteTrackingHost;
  openWiki: (location: EliteLocation, page: "boss" | "skill") => void | Promise<void>;
  reloadSkills: () => void;
  present?: (scene: EliteMarkerScene) => void;
  travel?: (mapId: number) => Promise<void>;
}>();
const emit = defineEmits<{ openChange: [open: boolean] }>();
const CONTINENTS = [{ id: 0, name: "Tyria" }, { id: 2, name: "Cantha" }, { id: 4, name: "Elona" }] as const;
const SHOW: readonly [EliteLearnedFilter, string][] = [["missing", "Not learned"], ["learned", "Learned"], ["any", "All"]];
const ALL_CLASSES = Object.keys(PROFESSIONS) as Profession[];
const LEGEND_ROWS = 6;

const root = ref<HTMLElement | null>(null);
const list = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const backButton = ref<HTMLButtonElement | null>(null);
const classes = ref<InstanceType<typeof EliteClasses> | null>(null);

// ---------- The character ----------
const character = computed(() => props.view.characterKey);
const plan = useEliteTracking(character, props.trackingHost);
const { tracking, busy, loaded, problem } = plan;
const preferences = computed(() => tracking.value.view);
function updatePreferences(value: Partial<EliteViewPreferences>) { plan.change({ kind: "view", view: { ...preferences.value, ...value } }); }
const ready = computed(() => !character.value || loaded.value);
const blocked = computed(() => !loaded.value || problem.value !== "");
const party = shallowRef(unavailableParty());
watch(() => props.view.observation, (observation) => { party.value = liveParty(observation); }, { immediate: true });
const known = computed(() => party.value.characterSkills);
const learned = (id: number) => eliteLearned(id, known.value) === "learned";
const mine = computed(() => party.value.player?.professions?.filter((value): value is Profession => value !== null) ?? []);
function skill(id: number): SkillPresentation {
  void props.catalogueVersion;
  return props.catalogue.get(skillId(id));
}
const elites = computed(() => {
  void props.catalogueVersion;
  return [...new Set(ELITE_LOCATIONS.map((entry) => entry.skillId))].filter((id) => props.catalogue.has(skillId(id)) && skill(id).elite);
});
/** Exact values follow this character's current attribute rank. */
const rankOf = (value: SkillPresentation) => value.attribute ? party.value.player?.attributes?.[value.attribute] ?? null : null;

// ---------- The way there ----------
const routes = computed(() => createEliteRoutes({ mapId: props.view.mapId, inOutpost: props.view.inOutpost, outposts: props.view.outposts }));
const best = (id: number) => routes.value.best(id, tracking.value.bosses)!;
const continentHere = computed(() => {
  const here = ELITE_LOCATIONS.find((entry) => entry.mapId === props.view.mapId);
  return props.view.world?.continent ?? (here ? eliteContinent(here.region) : 0);
});
const canTravel = (place: Readonly<{ here: boolean; outpost: UnlockedOutpost | null }>) =>
  props.view.canTravel && !place.here && place.outpost !== null && place.outpost.mapId !== props.view.mapId;
const travelling = ref(false);
const actionProblem = ref("");
async function goTo(outpost: UnlockedOutpost) {
  if (travelling.value || !props.travel) return;
  travelling.value = true; actionProblem.value = "";
  try { await props.travel(outpost.mapId); }
  catch (error) {
    // The player chose to stay in this area.
    if (!(error instanceof Error && error.name === "AbortError")) actionProblem.value = error instanceof Error ? error.message : "Travel could not start.";
  } finally { travelling.value = false; }
}
async function showWiki(location: EliteLocation, page: "boss" | "skill") {
  actionProblem.value = "";
  try { await props.openWiki(location, page); }
  catch { actionProblem.value = "The wiki could not open. Try the link again."; }
}

// ---------- Find skills ----------
const search = ref("");
const normalized = (text: string) => text.normalize("NFKD").replace(/[\p{M}’']/gu, "").toLocaleLowerCase();
const needle = computed(() => normalized(search.value.trim()));
const selectedClasses = computed(() => {
  const filter = preferences.value.professions;
  if (filter.kind === "custom") return filter.values;
  return filter.kind === "mine" && mine.value.length ? mine.value : ALL_CLASSES;
});
const inClasses = computed(() => elites.value.filter((id) => {
  const profession = skill(id).profession;
  return profession ? selectedClasses.value.includes(profession) : selectedClasses.value.length === ALL_CLASSES.length;
}));
const shown = computed(() => known.value ? preferences.value.learned : "any");
/** A search looks through every class and status: a player who names a skill wants that skill. */
const found = computed(() => needle.value
  ? elites.value.filter((id) => {
    const info = skill(id);
    return normalized([info.name, info.attribute ? attributeLabel(info.attribute) : "",
      ...routes.value.bosses(id).flatMap((route) => [route.location.boss, route.area])].join("\n")).includes(needle.value);
  })
  : inClasses.value.filter((id) => shown.value === "any" || (shown.value === "learned") === learned(id)));
const openContinent = ref<number | null>(null);
watch(continentHere, () => { openContinent.value = null; });
const sections = computed(() => {
  const open = openContinent.value ?? continentHere.value;
  const stops = eliteStops(found.value.map(best), open);
  return [...CONTINENTS].sort((a, b) => Number(b.id === open) - Number(a.id === open)).map((continent) => {
    const own = stops.filter((stop) => eliteContinent(stop.routes[0]!.location.region) === continent.id);
    return { ...continent, open: needle.value !== "" || continent.id === open, stops: own, count: own.reduce((sum, stop) => sum + stop.routes.length, 0) };
  }).filter((section) => section.count > 0 || (section.open && !needle.value && found.value.length > 0));
});
const learnedCount = computed(() => inClasses.value.filter(learned).length);

// ---------- My list ----------
const listed = (id: number) => tracking.value.skills.includes(id);
/** A learned skill is done, so it leaves the list without a change to the saved file. */
const openList = computed(() => tracking.value.skills.filter((id) => elites.value.includes(id) && !learned(id)));
const stops = computed(() => eliteStops(openList.value.map(best), continentHere.value));
const next = computed(() => stops.value[0]?.routes[0] ?? null);
const needs = (id: number) => {
  const profession = skill(id).profession;
  return profession && mine.value.length && !mine.value.includes(profession) ? `Needs ${PROFESSIONS[profession].name}` : "";
};
/** A boss whose walk starts elsewhere than its area's line says shows no time. */
const minutes = (route: EliteRoute, stop?: EliteStop) => !stop || route.start === stop.routes[0]!.start ? route.minutes : null;
function startText(stop: EliteStop): string {
  if (stop.here) return `You are here. Capture ${stop.routes.length > 1 ? "these skills" : "this skill"}.`;
  if (stop.outpost) return stop.outpost.mapId === props.view.mapId ? `Start here, in ${stop.outpost.name}.` : `Start from ${stop.outpost.name}.`;
  if (stop.routes[0]!.start) return `Start from ${stop.routes[0]!.start}.`;
  return props.view.outposts ? "No unlocked outpost is known on the way." : "Your outposts are not known yet.";
}
function toggle(id: number, route = best(id)) {
  if (listed(id)) plan.change({ kind: "remove", skillId: id });
  else if (route === routes.value.best(id)) plan.change({ kind: "track", skillId: id });
  else plan.change({ kind: "boss", locationId: route.location.id });
}
function showTab(mode: EliteViewPreferences["mode"]) {
  cluster.value = null;
  if (preferences.value.mode !== mode) updatePreferences({ mode });
  if (list.value) list.value.scrollTop = 0;
}

// ---------- One skill, or the skills at one spot ----------
const selected = ref<number | null>(null);
/** The boss shown for the selected skill when it is not the best one. */
const picked = ref<string | null>(null);
const cluster = ref<readonly EliteRoute[] | null>(null);
const selectedRoute = computed(() => selected.value === null ? null
  : routes.value.bosses(selected.value).find((route) => route.location.id === picked.value) ?? best(selected.value));
function select(id: number, location: string | null = null, event?: MouseEvent) {
  selected.value = id; picked.value = location; hot.value = [];
  if (event?.detail === 0) void nextTick(() => backButton.value?.focus({ preventScroll: true }));
}
function chooseBoss(route: EliteRoute) {
  picked.value = route.location.id;
  if (listed(route.location.skillId)) plan.change({ kind: "boss", locationId: route.location.id });
}
function leaveDetail() {
  const id = selected.value; const focused = root.value?.contains(document.activeElement);
  selected.value = null; picked.value = null;
  if (focused) void nextTick(() => root.value?.querySelector<HTMLButtonElement>(`[data-skill-id="${id}"]`)?.focus({ preventScroll: true }));
}

// A button that removes itself (a star in My list, another boss, a closed continent) leaves the keyboard in the planner.
watch([openList, openContinent, picked], () => {
  if (!root.value?.contains(document.activeElement)) return;
  void nextTick(() => {
    if (!root.value?.contains(document.activeElement)) (backButton.value ?? list.value)?.focus({ preventScroll: true });
  });
});

// ---------- Map markers ----------
/** Locations under the pointer, in a row or on the map. */
const hot = ref<readonly string[]>([]);
const targetId = computed(() => (open.value ? selectedRoute.value : null)?.location.id
  ?? (preferences.value.mode === "tracked" || !props.view.world ? next.value?.location.id : undefined));
const marked = (location: EliteLocation, points: EliteLocation["points"], positions: boolean): readonly EliteSceneMarker[] => points.map(([mapX, mapY], index) => ({
  key: `${location.id}:${index}`, locationId: location.id, skillId: location.skillId, mapId: location.mapId, mapX, mapY,
  iconUrl: skill(location.skillId).iconUrl, hovered: hot.value.includes(location.id), captured: learned(location.skillId),
  emphasis: location.id === targetId.value ? "target" : listed(location.skillId) && !learned(location.skillId) ? "saved" : "match",
  ...(location.loop && { loop: location.loop }),
  position: positions && location.points.length > 1 ? `${index + 1}/${location.points.length}` : null,
}));
const worldMarkers = computed(() => {
  const world = props.view.world;
  if (!world || !ready.value) return [];
  const on = (route: EliteRoute) => eliteContinent(route.location.region) === world.continent;
  // A selected skill shows every boss and every spot; a list shows one marker for each skill.
  if (open.value && selected.value !== null) return routes.value.bosses(selected.value).filter(on).flatMap((route) =>
    marked(route.location, route.location.points, route.location.id === targetId.value || hot.value.includes(route.location.id)));
  // An empty list shows what Find skills does: a map without any marker looks broken.
  const shownRoutes = cluster.value ?? (preferences.value.mode === "tracked" && openList.value.length ? openList.value
    : [...new Set([...found.value, ...(needle.value ? [] : openList.value)])]).map(best);
  return shownRoutes.filter(on).flatMap((route) => marked(route.location, route.location.points.slice(0, 1), false));
});
/** Bosses in this area that still have a skill for this character, whatever the planner filters say. */
const areaRoutes = computed(() => {
  if (!props.view.mission || !props.view.missionMarkers || !ready.value) return [];
  return ELITE_LOCATIONS.filter((entry) => entry.mapId === props.view.mapId && elites.value.includes(entry.skillId) && !learned(entry.skillId)
    && (listed(entry.skillId) || !mine.value.length || mine.value.includes(skill(entry.skillId).profession!)))
    .map(routes.value.of).sort((a, b) => Number(listed(b.location.skillId)) - Number(listed(a.location.skillId)) || a.effort - b.effort);
});
const areaHasElites = computed(() => ELITE_LOCATIONS.some((entry) => entry.mapId === props.view.mapId));
const scene = computed<EliteMarkerScene>(() => ({ world: worldMarkers.value,
  mission: props.view.mission?.transform ? areaRoutes.value.flatMap((route) => marked(route.location, route.location.points, true)) : [] }));
watch(scene, (value) => props.present?.(value), { immediate: true });

const routesOf = (ids: readonly string[]) => ids.flatMap((id) => {
  const location = ELITE_LOCATIONS.find((entry) => entry.id === id);
  return location ? [routes.value.of(location)] : [];
});
const oneEach = (places: readonly EliteRoute[]) => [...new Map(places.map((route) => [route.location.skillId, route] as const).reverse()).values()].reverse();
const tip = ref<{ routes: readonly EliteRoute[]; style: Record<string, string> } | null>(null);
/** The host reports the drawn marker under the pointer while the game routes it to that map. */
function pointer(hit: EliteMapHit | null) {
  hot.value = hit?.locationIds ?? [];
  if (!hit) { tip.value = null; return; }
  const left = hit.x + 320 > window.innerWidth; const up = hit.y + 160 > window.innerHeight;
  tip.value = { routes: oneEach(routesOf(hit.locationIds)), style: {
    [left ? "right" : "left"]: `${left ? window.innerWidth - hit.x + 24 : hit.x + 24}px`,
    [up ? "bottom" : "top"]: `${up ? window.innerHeight - hit.y - 12 : Math.max(8, hit.y - 12)}px` } };
}
/** A marker click opens its skill, or the list of skills that share the marker. */
function activate(hit: EliteMapHit) {
  const places = oneEach(routesOf(hit.locationIds));
  if (!places[0]) return;
  tip.value = null;
  if (places.length > 1) { selected.value = null; picked.value = null; cluster.value = places; if (list.value) list.value.scrollTop = 0; }
  else select(places[0].location.skillId, places[0].location.id);
  setOpen(true);
}

// ---------- Notices ----------
const { notice, show: showNotice, dismiss: dismissNotice } = useNotice<{ title: string; detail: string }>(() => 8000);
/**
 * A capture adds a skill and keeps all others. Loading, a character switch and a late read of the
 * previous character change the learned skills in other ways, so they never announce one.
 */
watch([character, known], ([key, now], [oldKey, before]) => {
  if (!now || !before || key !== oldKey || !loaded.value) return;
  const gained = [...now.unlocked].filter((id) => !before.unlocked.has(id));
  if (!gained.length || gained.length > 3 || [...before.unlocked].some((id) => !now.unlocked.has(id))) return;
  const done = gained.filter((id) => listed(id)).at(-1);
  if (done === undefined) return;
  showNotice({ title: `${skill(done).name} learned`, detail: next.value
    ? `Next on your list: ${skill(next.value.location.skillId).name}, ${next.value.location.boss} in ${next.value.area}` : "Your list is done." });
});

// ---------- The window ----------
const open = ref(false);
function setOpen(value: boolean, keyboard = false, remember = true) {
  if (remember && preferences.value.panelOpen !== value) updatePreferences({ panelOpen: value });
  open.value = value; hot.value = []; tip.value = null;
  emit("openChange", value);
  if (keyboard) void nextTick(() => (value ? searchInput.value : trigger.value)?.focus({ preventScroll: true }));
}
/** Opens one skill for another Feature, such as the Build Library. */
function find(id: number) {
  if (!elites.value.includes(id) && !ELITE_LOCATIONS.some((entry) => entry.skillId === id)) return;
  cluster.value = null; select(id); setOpen(true);
}
function close(event?: MouseEvent) { setOpen(false, event ? event.detail === 0 : root.value?.contains(document.activeElement) === true); }
function back() {
  if (classes.value?.close()) return;
  if (selected.value !== null) leaveDetail();
  else if (cluster.value) cluster.value = null;
  else if (search.value) search.value = "";
  else close();
}
watch(search, () => { cluster.value = null; if (list.value) list.value.scrollTop = 0; });
watch(character, () => {
  selected.value = null; picked.value = null; cluster.value = null; search.value = ""; openContinent.value = null; actionProblem.value = "";
  dismissNotice(); setOpen(false, false, false);
});
watch([() => Boolean(props.view.world), loaded], ([world, isReady], [previous]) => {
  if (!world && previous) setOpen(false, false, false);
  else if (world && isReady) setOpen(preferences.value.panelOpen, false, false);
});
watch(() => props.view.mission, (value, previous) => { if (!value && previous && !props.view.world) setOpen(false, false, false); });
const viewport = ref({ width: window.innerWidth, height: window.innerHeight });
function measure() { viewport.value = { width: window.innerWidth, height: window.innerHeight }; }
onMounted(() => window.addEventListener("resize", measure));
onBeforeUnmount(() => { window.removeEventListener("resize", measure); plan.dispose(); });
const corner = computed(() => {
  const box = props.view.world?.box;
  return box ? { top: `${Math.max(12, box.top + 12)}px`, right: `${Math.max(12, viewport.value.width - box.left - box.width + 12)}px` } : { top: "16px", right: "16px" };
});
/** Most of the window, and always inside the map, so the map's own controls below stay free. */
const panelStyle = computed(() => {
  const box = props.view.world?.box;
  const room = Math.min(box ? box.height - 24 : Infinity, viewport.value.height - (box ? Math.max(12, box.top + 12) : 16) - 16);
  return { ...corner.value, height: `${Math.max(0, Math.min(room, Math.max(440, viewport.value.height * 0.8)))}px` };
});
/** The area's list stands beside the Mission Map, on the side with more room. */
const legendStyle = computed(() => {
  const box = props.view.mission!.box;
  const right = viewport.value.width - box.left - box.width;
  const top = `${Math.max(8, box.top)}px`;
  return box.left >= right ? { top, right: `${viewport.value.width - box.left + 8}px` } : { top, left: `${box.left + box.width + 8}px` };
});
const legendFits = computed(() => {
  const box = props.view.mission?.box;
  return !!box && Math.max(box.left, viewport.value.width - box.left - box.width) >= 260;
});
defineExpose({ find, close, back, pointer, activate });
</script>
<template>
  <div ref="root" class="elite-skills-root">
    <button v-if="view.world && !open" ref="trigger" class="ui-button elite-open" :style="corner" :aria-expanded="false"
      :title="problem ? 'Your list has a problem. Open to see it.' : 'Open the elite skill planner'" @click="setOpen(true, $event.detail === 0)">Elite skills<template v-if="openList.length"> · {{ openList.length }} on my list</template><span v-if="problem" role="alert" aria-label="Your list has a problem. Open to see it."> !</span></button>
    <section v-if="open" class="ui-frame elite-panel" :style="panelStyle" aria-label="Elite skills">
      <header class="elite-head">
        <button v-if="selectedRoute" ref="backButton" class="ui-link elite-back" @click="leaveDetail">‹ Back to list</button>
        <template v-else>
          <h2 class="ui-panel-title">Elite skills</h2>
          <span v-if="known && preferences.mode === 'browse'" class="elite-count">{{ learnedCount }} of {{ inClasses.length }} learned</span>
        </template>
        <button class="ui-window-close" aria-label="Hide Elite skills" @click="close">×</button>
      </header>
      <div v-if="problem" class="elite-message" role="alert">
        <p>{{ problem }}</p><button class="ui-button" :disabled="busy" @click="plan.retry">Retry</button>
        <button v-if="loaded" class="ui-link" @click="plan.dismissError">Restore saved setup</button>
      </div>
      <p v-if="actionProblem" class="elite-message" role="alert">{{ actionProblem }}</p>
      <div v-if="catalogueProblem" class="elite-message" role="status"><p>{{ catalogueProblem }}</p><button class="ui-link" @click="reloadSkills">Reload skills</button></div>
      <p v-if="!character" class="elite-message">Select a PvE character to keep a list. You can still browse.</p>

      <EliteDetail v-if="selectedRoute" :key="selectedRoute.location.skillId" :skill="skill(selectedRoute.location.skillId)" :rank="rankOf(skill(selectedRoute.location.skillId))"
        :route="selectedRoute" :bosses="routes.bosses(selectedRoute.location.skillId)" :listed="listed(selectedRoute.location.skillId)" :learned="learned(selectedRoute.location.skillId)"
        :disabled="blocked" :can-travel="canTravel(selectedRoute)" :travelling="travelling" @travel="goTo(selectedRoute.outpost!)"
        @toggle="toggle(selectedRoute.location.skillId, selectedRoute)" @boss="chooseBoss" @wiki="showWiki(selectedRoute!.location, $event)" />

      <div v-show="!selectedRoute" class="elite-lists">
        <div class="ui-segment elite-tabs" data-fill role="group" aria-label="Planner view">
          <button :aria-pressed="preferences.mode === 'browse'" :disabled="!ready" @click="showTab('browse')">Find skills</button>
          <button :aria-pressed="preferences.mode === 'tracked'" :disabled="!ready" @click="showTab('tracked')">My list<template v-if="openList.length"> ({{ openList.length }})</template></button>
        </div>
        <div v-show="preferences.mode === 'browse'" class="elite-tools">
          <label class="ui-input-group">
            <svg class="ui-search-glyph" viewBox="0 0 20 20" aria-hidden="true" v-html="SEARCH_GLYPH"></svg>
            <input ref="searchInput" v-model="search" type="search" maxlength="200" placeholder="Skill, boss or area" aria-label="Search skill, boss or area" autocomplete="off">
          </label>
          <div class="elite-filter-line">
            <EliteClasses ref="classes" :selected="selectedClasses" :mine="mine" :disabled="!ready" @mine="updatePreferences({ professions: { kind: 'mine' } })"
              @all="updatePreferences({ professions: { kind: 'all' } })" @custom="updatePreferences({ professions: { kind: 'custom', values: $event } })" />
            <div class="ui-segment" role="group" aria-label="Learned status">
              <button v-for="[value, label] in SHOW" :key="value" :aria-pressed="shown === value" :disabled="!ready || (!known && value !== 'any')" @click="updatePreferences({ learned: value })">{{ label }}</button>
            </div>
          </div>
          <p v-if="character && !known" class="elite-support">Can’t read this character’s learned skills yet. Showing all skills.</p>
        </div>
        <div ref="list" class="ui-scroll elite-list" tabindex="-1">
          <div v-if="catalogueVersion === 0 && !catalogueProblem" class="ui-empty" role="status"><span class="ui-skeleton" aria-hidden="true"></span><p>Loading skill details…</p></div>

          <template v-else-if="cluster">
            <div class="elite-area"><h3>{{ cluster.length }} skills at this spot</h3><button class="ui-link" @click="cluster = null">Show all</button></div>
            <EliteRow v-for="route in cluster" :key="route.location.id" :minutes="minutes(route)" :skill="skill(route.location.skillId)" :route="route" :listed="listed(route.location.skillId)" :learned="learned(route.location.skillId)" :disabled="blocked"
              @select="select(route.location.skillId, route.location.id, $event)" @toggle="toggle(route.location.skillId, route)" @hover="hot = $event ? [route.location.id] : []" />
          </template>

          <template v-else-if="preferences.mode === 'tracked'">
            <div v-if="!openList.length" class="ui-empty">
              <strong>Your list is empty</strong><p>Click the star next to a skill to add it.</p>
              <button class="ui-button" :disabled="!ready" @click="showTab('browse')">Find skills</button>
            </div>
            <div v-for="(stop, index) in stops" :key="stop.mapId" class="elite-stop" :data-next="index === 0 || undefined">
              <div class="elite-area"><h3>{{ index + 1 }}. {{ stop.area }}</h3>
                <button v-if="index > 0 && canTravel(stop)" class="ui-link" :disabled="travelling" :title="`Travel to ${stop.outpost!.name}`" :aria-label="`Travel to ${stop.outpost!.name}`" @click="goTo(stop.outpost!)">{{ stop.outpost!.name }} ›</button></div>
              <p v-if="index === 0" class="elite-support elite-start">{{ startText(stop) }}</p>
              <EliteRow v-for="route in stop.routes" :key="route.location.id" :skill="skill(route.location.skillId)" :route="route" :minutes="minutes(route, stop)" listed :learned="false" :disabled="blocked" :needs="needs(route.location.skillId)"
                @select="select(route.location.skillId, null, $event)" @toggle="toggle(route.location.skillId)" @hover="hot = $event ? [route.location.id] : []" />
              <button v-if="index === 0 && canTravel(stop)" class="ui-button elite-go" data-variant="primary" :disabled="travelling" @click="goTo(stop.outpost!)">Travel to {{ stop.outpost!.name }}</button>
            </div>
          </template>

          <template v-else>
            <template v-for="section in sections" :key="section.id">
              <button v-if="!section.open" class="elite-continent" @click="openContinent = section.id; list!.scrollTop = 0"><strong>{{ section.name }}</strong><small>{{ section.count }} {{ section.count === 1 ? "skill" : "skills" }}</small><span aria-hidden="true">›</span></button>
              <template v-else>
                <div class="elite-continent"><strong>{{ section.name }}</strong><small>{{ !section.count ? "Nothing left here for these classes" : needle ? "" : view.world && section.id !== continentHere ? "Not on the open map" : view.outposts ? "Shortest walk first" : "" }}</small></div>
                <template v-for="stop in section.stops" :key="stop.mapId">
                  <div class="elite-area"><h3>{{ stop.area }} <small v-if="stop.here">You are here</small></h3>
                    <button v-if="canTravel(stop)" class="ui-link" :disabled="travelling" :title="`Travel to ${stop.outpost!.name}`" :aria-label="`Travel to ${stop.outpost!.name}`" @click="goTo(stop.outpost!)">{{ stop.outpost!.name }} ›</button></div>
                  <EliteRow v-for="route in stop.routes" :key="route.location.id" :skill="skill(route.location.skillId)" :route="route" :minutes="minutes(route, stop)" :listed="listed(route.location.skillId)" :learned="learned(route.location.skillId)" :disabled="blocked"
                    @select="select(route.location.skillId, null, $event)" @toggle="toggle(route.location.skillId)" @hover="hot = $event ? [route.location.id] : []" />
                </template>
              </template>
            </template>
            <div v-if="!found.length && needle" class="ui-empty"><strong>Nothing matches “{{ search.trim() }}”</strong><p>Search by skill, boss, area or attribute.</p></div>
            <div v-else-if="!found.length" class="ui-empty">
              <strong>{{ !selectedClasses.length ? "No class chosen" : shown === "learned" ? "No elites learned yet" : "All done for these classes" }}</strong>
              <button v-if="selectedClasses.length < ALL_CLASSES.length" class="ui-button" :disabled="!ready" @click="updatePreferences({ professions: { kind: 'all' } })">Show every class</button>
            </div>
          </template>
        </div>
      </div>
    </section>

    <aside v-if="view.mission && view.missionMarkers && !view.world && !open && areaHasElites && ready && legendFits" class="ui-frame elite-legend" :style="legendStyle" aria-label="Elites in this area">
      <h3>Elites here</h3>
      <div v-for="route in areaRoutes.slice(0, LEGEND_ROWS)" :key="route.location.id" class="elite-legend-row">
        <img v-if="skill(route.location.skillId).iconUrl" :src="skill(route.location.skillId).iconUrl!" alt="" draggable="false">
        <span><strong>{{ skill(route.location.skillId).name }}<i v-if="listed(route.location.skillId)" title="On my list"> ★</i></strong>
          <small>{{ route.location.boss }}<template v-if="route.location.points.length > 1"> · one of {{ route.location.points.length }} spots</template><template v-if="route.caveat"> · <span class="elite-caveat">{{ route.caveat }}</span></template></small></span>
      </div>
      <p v-if="areaRoutes.length > LEGEND_ROWS">and {{ areaRoutes.length - LEGEND_ROWS }} more on the map</p>
      <p v-else-if="!areaRoutes.length">None left here for your classes.</p>
    </aside>

    <div v-if="tip" class="ui-frame elite-tip" role="tooltip" :style="tip.style">
      <template v-if="tip.routes.length > 1">
        <strong>{{ tip.routes.length }} skills here</strong>
        <small v-for="route in tip.routes.slice(0, 5)" :key="route.location.id">{{ skill(route.location.skillId).name }}</small>
        <small v-if="tip.routes.length > 5">and {{ tip.routes.length - 5 }} more</small>
      </template>
      <template v-else v-for="route in tip.routes" :key="route.location.id">
        <strong>{{ skill(route.location.skillId).name }}</strong>
        <small>{{ route.location.boss }} · {{ route.area }}</small>
        <small v-if="route.location.points.length > 1">Appears at one of {{ route.location.points.length }} spots</small>
        <small v-if="route.caveat" class="elite-caveat">{{ route.caveat }}</small>
      </template>
    </div>

    <div v-if="notice" class="ui-frame elite-notice" role="status">
      <strong>{{ notice.title }}</strong><span>{{ notice.detail }}</span>
      <button class="ui-window-close" aria-label="Dismiss" @click="dismissNotice">×</button>
    </div>
  </div>
</template>
