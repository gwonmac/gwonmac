import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { ref } from "vue";
import EliteSkillsApp from "./EliteSkillsApp.vue";
import { ELITE_FIXTURE_SKILLS, eliteFixtureView } from "./elite-fixture";
import { createSkillCatalogue } from "./skill-catalog";
import { useEliteTracking, type EliteTrackingHost } from "./use-elite-tracking";
import { ELITE_LOCATIONS } from "../../../shared/elite-locations";
import { EMPTY_ELITE_TRACKING, changeEliteTracking, type EliteTracking } from "../../../shared/elite-skills";
import { travelCharacterKey, type TravelCharacterKey } from "../../../shared/travel-history";
import { eliteDots, eliteMarkerAt, eliteSpawnLinks, eliteZoomGrowth, placeEliteMarkers, type EliteMapHit, type EliteMarkerScene, type EliteSceneMarker } from "../../../shared/elite-map-scene";
import type { EliteLocation } from "../../../shared/elite-skills";
import { installEliteMapPointer } from "../../../shared/ui/elite-map-pointer";
import { skillId } from "../../../shared/builds/library";
function host(): EliteTrackingHost {
  const saved = new Map<string, EliteTracking>();
  return { get: vi.fn(async ({ characterKey }) => saved.get(characterKey) ?? EMPTY_ELITE_TRACKING), update: vi.fn(async ({ characterKey, change }) => {
    const current = changeEliteTracking(saved.get(characterKey) ?? EMPTY_ELITE_TRACKING, change, ELITE_LOCATIONS);
    saved.set(characterKey, current); return current;
  }) };
}
let scenes: EliteMarkerScene[] = [];
const scene = () => scenes.at(-1)!;
const ids = (markers: readonly EliteSceneMarker[]) => [...new Set(markers.map(marker => marker.locationId))];
async function planner(trackingHost = host(), catalogue = createSkillCatalogue(ELITE_FIXTURE_SKILLS)) {
  scenes = [];
  const wrapper = mount(EliteSkillsApp, { attachTo: document.body, props: {
    view: eliteFixtureView(), catalogue, catalogueVersion: 1,
    catalogueProblem: "", trackingHost, openWiki: vi.fn(), reloadSkills: vi.fn(),
    present: (next: EliteMarkerScene) => { scenes.push(next); }, travel: vi.fn(async () => {}),
  } });
  await flushPromises();
  if (wrapper.find('.elite-open').exists()) await wrapper.get('.elite-open').trigger('click');
  await flushPromises();
  return wrapper;
}
type PlannerApi = { find(id: number): void; back(): void; pointer(hit: EliteMapHit | null): void; activate(hit: EliteMapHit): void };
const api = (wrapper: Awaited<ReturnType<typeof planner>>) => wrapper.vm as unknown as PlannerApi;
const hitOn = (surface: EliteMapHit["surface"], ...locations: readonly EliteLocation[]): EliteMapHit =>
  ({ surface, locationIds: locations.map(location => location.id), x: 120, y: 140 });
function sceneOf(locations: readonly EliteLocation[], target: string | null = null): EliteSceneMarker[] {
  return locations.flatMap(location => location.points.map(([mapX, mapY], index) => ({ key: `${location.id}:${index}`, locationId: location.id,
    skillId: location.skillId, mapId: location.mapId, mapX, mapY, iconUrl: null, hovered: false, captured: false, position: null,
    emphasis: location.id === target ? "target" as const : "match" as const })));
}
const lissah = ELITE_LOCATIONS.find((entry) => entry.boss === "Lissah the Packleader")!;

const skillNamed = (name: string) => ELITE_FIXTURE_SKILLS.find(skill => skill.name === name)!;
const KEY = eliteFixtureView().characterKey!;
type Wrapper = Awaited<ReturnType<typeof planner>>;
const rows = (wrapper: Wrapper) => wrapper.findAll('.elite-row').map(row => row.find('strong').text());
const button = (wrapper: Wrapper, text: string) => wrapper.findAll('button').find(entry => entry.text().startsWith(text))!;
/** Every continent's skills, as a player who opens each one would see them. */
async function allRows(wrapper: Wrapper) {
  const names = [...rows(wrapper)];
  for (const name of ['Tyria', 'Cantha', 'Elona']) {
    const closed = wrapper.findAll('button.elite-continent').find(entry => entry.text().startsWith(name));
    if (closed) { await closed.trigger('click'); names.push(...rows(wrapper)); }
  }
  return [...new Set(names)].sort();
}

describe("Find skills", () => {
  it("lists what this character's own classes still miss, and follows the learned choice", async () => {
    const wrapper = await planner();
    const own = ELITE_FIXTURE_SKILLS.filter(skill => skill.profession === 'W' || skill.profession === 'R').map(skill => skill.name).sort();
    expect(await allRows(wrapper)).toEqual(own);
    await wrapper.setProps({ view: eliteFixtureView(false, false, true) });
    expect(await allRows(wrapper)).toEqual(own.filter(name => name !== 'Eviscerate'));
    expect(wrapper.get('.elite-count').text()).toBe(`1 of ${own.length} learned`);
    await button(wrapper, 'Learned').trigger('click');
    expect(await allRows(wrapper)).toEqual(['Eviscerate']);
    await wrapper.setProps({ view: eliteFixtureView(false, false, false, 3) });
    await button(wrapper, 'Not learned').trigger('click');
    expect(await allRows(wrapper)).toContain('Restore Condition');
    wrapper.unmount();
  });
  it("shows every skill and says why while the learned skills cannot be read", async () => {
    const wrapper = await planner();
    await wrapper.setProps({ view: { ...eliteFixtureView(), observation: { status: 'waiting' } } });
    expect(button(wrapper, 'Not learned').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.elite-tools').text()).toContain('Can’t read this character’s learned skills yet');
    expect(await allRows(wrapper)).toEqual(ELITE_FIXTURE_SKILLS.map(skill => skill.name).sort());
    await wrapper.setProps({ view: eliteFixtureView() });
    expect(button(wrapper, 'Not learned').attributes('aria-pressed')).toBe('true');
    wrapper.unmount();
  });
  it("searches skills, bosses and areas in every class, without accents or apostrophes", async () => {
    const wrapper = await planner();
    const search = async (text: string) => { await wrapper.get('input[type="search"]').setValue(text); return rows(wrapper); };
    expect(await search('restore cond')).toEqual(['Restore Condition']);
    expect(await search('Lissah')).toEqual(['Eviscerate']);
    const apostrophe = ELITE_LOCATIONS.find(entry => ELITE_FIXTURE_SKILLS.some(skill => skill.id === entry.skillId) && entry.boss.includes("'"))!;
    expect(await search(apostrophe.boss.replaceAll("'", ''))).toContain(ELITE_FIXTURE_SKILLS.find(skill => skill.id === apostrophe.skillId)!.name);
    expect(await search('zzzz')).toEqual([]);
    expect(wrapper.get('.ui-empty').text()).toContain('Nothing matches “zzzz”');
    wrapper.unmount();
  });
  it("keeps the keyboard in the planner when the pressed button goes away", async () => {
    const wrapper = await planner();
    await wrapper.get('[aria-label="My list: Eviscerate"]').trigger('click');
    await flushPromises();
    await button(wrapper, 'My list (1)').trigger('click');
    const star = wrapper.get<HTMLElement>('.elite-stop [aria-label="My list: Eviscerate"]');
    star.element.focus();
    await star.trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('.elite-list').element);
    wrapper.unmount();
  });
  it("keeps chosen classes for the character, not for another one", async () => {
    const api = host();
    let wrapper = await planner(api);
    await wrapper.get('.elite-class-button').trigger('click');
    await wrapper.findAll('.elite-class-grid button').find(entry => entry.text() === 'Ranger')!.trigger('click');
    await flushPromises();
    wrapper.unmount();
    wrapper = await planner(api);
    expect(wrapper.get('.elite-class-button').attributes('aria-label')).toBe('Classes: Warrior');
    await wrapper.setProps({ view: eliteFixtureView(false, true) });
    await flushPromises();
    await wrapper.get('.elite-open').trigger('click');
    expect(wrapper.get('.elite-class-button').attributes('aria-label')).toBe('Classes: Warrior, Ranger');
    wrapper.unmount();
  });
  it("keeps unsaved changes visible and retries the intended action", async () => {
    const api = host();
    const update = vi.spyOn(api, 'update');
    const wrapper = await planner(api);
    const star = () => wrapper.get('[aria-label="My list: Eviscerate"]');
    update.mockRejectedValueOnce(new Error('disk full'));
    await star().trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Changes are not saved');
    expect(star().attributes('aria-pressed')).toBe('true');
    await wrapper.get('[role="alert"] .ui-button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect((await api.get({ characterKey: KEY })).skills).toEqual([lissah.skillId]);
    wrapper.unmount();
  });
  it("ignores an old character's pending load and save after switching characters", async () => {
    const character = ref<TravelCharacterKey | null>(travelCharacterKey('0123456789abcdef'));
    let resolveLoad!: (value: EliteTracking) => void;
    let resolveSave!: (value: EliteTracking) => void;
    const api: EliteTrackingHost = { get: vi.fn().mockImplementationOnce(() => new Promise((resolve) => { resolveLoad = resolve; })).mockResolvedValue(EMPTY_ELITE_TRACKING),
      update: () => new Promise((resolve) => { resolveSave = resolve; }) };
    const controller = useEliteTracking(character, api);
    character.value = travelCharacterKey('fedcba9876543210');
    await flushPromises();
    resolveLoad({ ...EMPTY_ELITE_TRACKING, skills: [338], bosses: [lissah.id] });
    await flushPromises();
    expect(controller.tracking.value.skills).toEqual([]);
    void controller.change({ kind: 'track', skillId: 338 });
    character.value = null;
    await flushPromises();
    resolveSave({ ...EMPTY_ELITE_TRACKING, skills: [338], bosses: [lissah.id] });
    await flushPromises();
    expect(controller.tracking.value.skills).toEqual([]);
    expect(controller.loaded.value).toBe(false);
    controller.dispose();
  });
  it("finishes rapid edits for the correct character while a save is pending", async () => {
    const character = ref<TravelCharacterKey | null>(travelCharacterKey('0123456789abcdef'));
    const api = host();
    const update = api.update;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    api.update = vi.fn(async value => { await gate; return update(value); });
    const plan = useEliteTracking(character, api);
    await flushPromises();
    for (const learned of ['learned', 'missing', 'any'] as const) plan.change({ kind: 'view', view: { ...plan.tracking.value.view, learned } });
    plan.change({ kind: 'track', skillId: 338 });
    expect(plan.tracking.value.view.learned).toBe('any');
    character.value = travelCharacterKey('fedcba9876543210');
    await flushPromises();
    release();
    await flushPromises();
    expect(plan.tracking.value.view.learned).toBe('missing');
    expect(plan.tracking.value.skills).toEqual([]);
    const old = await api.get({ characterKey: '0123456789abcdef' });
    expect(old.view.learned).toBe('any');
    expect(old.skills).toEqual([338]);
    plan.dispose();
  });
  it("waits for queued edits when returning to a character before its save completes", async () => {
    const key = travelCharacterKey('0123456789abcdef');
    const character = ref<TravelCharacterKey | null>(key);
    const api = host();
    const update = api.update;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    api.update = async value => { await gate; return update(value); };
    const plan = useEliteTracking(character, api);
    await flushPromises();
    plan.change({ kind: 'view', view: { ...plan.tracking.value.view, learned: 'learned' } });
    plan.change({ kind: 'view', view: { ...plan.tracking.value.view, learned: 'any' } });
    character.value = travelCharacterKey('fedcba9876543210');
    await flushPromises();
    character.value = key;
    await flushPromises();
    expect(plan.loaded.value).toBe(false);
    release();
    await flushPromises();
    expect(plan.tracking.value.view.learned).toBe('any');
    expect(plan.loaded.value).toBe(true);
    plan.dispose();
  });
});

describe("My list", () => {
  it("keeps the Find skills markers on the map while the list is empty", async () => {
    const wrapper = await planner();
    const found = ids(scene().world);
    expect(found.length).toBeGreaterThan(0);
    await button(wrapper, 'My list').trigger('click'); await flushPromises();
    expect(ids(scene().world)).toEqual(found);
    wrapper.unmount();
  });
  it("numbers the stops, starts here, and moves on when the skill is captured", async () => {
    const api = host();
    await api.update({ characterKey: KEY, change: { kind: 'track', skillId: skillNamed('Barrage').id } });
    await api.update({ characterKey: KEY, change: { kind: 'track', skillId: lissah.skillId } });
    const wrapper = await planner(api);
    await button(wrapper, 'My list (2)').trigger('click');
    expect(rows(wrapper)).toEqual(['Eviscerate', 'Barrage']);
    expect(wrapper.get('.elite-stop[data-next]').text()).toContain('1. Bjora MarchesYou are here. Capture this skill.');
    expect(wrapper.find('.elite-go').exists()).toBe(false);
    expect(scene().world.find(marker => marker.emphasis === 'target')?.locationId).toBe(lissah.id);
    await wrapper.setProps({ view: eliteFixtureView(false, false, true) });
    await flushPromises();
    expect(wrapper.get('.elite-notice').text()).toContain('Eviscerate learned');
    expect(wrapper.get('.elite-notice').text()).toContain('Next on your list: Barrage');
    expect(rows(wrapper)).toEqual(['Barrage']);
    // A learned skill is hidden, never deleted: a wrong read must not cost the player their list.
    expect((await api.get({ characterKey: KEY })).skills).toEqual([skillNamed('Barrage').id, lissah.skillId]);
    await wrapper.get('.elite-go').trigger('click');
    expect(wrapper.props('travel')).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
  it("never announces a capture after loading, a character switch, or a late read of the old character", async () => {
    const api = host();
    for (const characterKey of [KEY, eliteFixtureView(false, true).characterKey!]) await api.update({ characterKey, change: { kind: 'track', skillId: lissah.skillId } });
    const wrapper = await planner(api);
    const show = async (view: ReturnType<typeof eliteFixtureView>) => { await wrapper.setProps({ view }); await flushPromises(); };
    await show({ ...eliteFixtureView(), observation: { status: 'waiting' } });
    await show(eliteFixtureView(false, false, true));
    await show(eliteFixtureView(false, true, false));
    await show({ ...eliteFixtureView(false, true), observation: { status: 'waiting' } });
    await show(eliteFixtureView(false, true, true));
    expect(wrapper.find('.elite-notice').exists()).toBe(false);
    wrapper.unmount();
  });
  it("says so when a trip fails, and stays quiet when the player cancels it", async () => {
    const api = host();
    await api.update({ characterKey: KEY, change: { kind: 'track', skillId: skillNamed('Barrage').id } });
    const wrapper = await planner(api);
    await button(wrapper, 'My list').trigger('click');
    await wrapper.setProps({ travel: vi.fn(async () => { throw new DOMException('Stayed', 'AbortError'); }) });
    await wrapper.get('.elite-go').trigger('click'); await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    await wrapper.setProps({ travel: vi.fn(async () => { throw new Error('You cannot travel now.'); }) });
    await wrapper.get('.elite-go').trigger('click'); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('You cannot travel now.');
    await wrapper.setProps({ view: { ...eliteFixtureView(), canTravel: false } });
    expect(wrapper.find('.elite-go').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe("one skill", () => {
  it("shows every boss on the map, keeps the chosen one, and returns to the same place in the list", async () => {
    const api = host();
    const wrapper = await planner(api);
    await wrapper.get('[aria-label="My list: Eviscerate"]').trigger('click');
    const row = wrapper.get(`[data-skill-id="${lissah.skillId}"]`);
    (row.element as HTMLButtonElement).focus();
    await row.trigger('click', { detail: 0 });
    await flushPromises();
    expect(document.activeElement?.textContent).toBe('‹ Back to list');
    expect(wrapper.get('.elite-boss').text()).toContain('Lissah the Packleader');
    const bosses = ELITE_LOCATIONS.filter(entry => entry.skillId === lissah.skillId);
    expect(wrapper.findAll('.elite-place')).toHaveLength(bosses.length - 1);
    expect(ids(scene().world).sort()).toEqual(bosses.filter(entry => entry.points.length && ['Tyria', 'Eye of the North'].includes(entry.region)).map(entry => entry.id).sort());
    await wrapper.get('.elite-place').trigger('click');
    await flushPromises();
    const [chosen] = (await api.get({ characterKey: KEY })).bosses;
    expect(wrapper.get('.elite-boss').text()).toContain(ELITE_LOCATIONS.find(entry => entry.id === chosen)!.boss);
    expect(chosen).not.toBe(lissah.id);
    await wrapper.get('.elite-back').trigger('click');
    await flushPromises();
    expect((document.activeElement as HTMLElement).dataset.skillId).toBe(String(lissah.skillId));
    wrapper.unmount();
  });
  it("goes back one step at a time and closes last", async () => {
    const wrapper = await planner();
    await wrapper.get('input[type="search"]').setValue('Barrage');
    await wrapper.get('.elite-row-main').trigger('click');
    api(wrapper).back(); await flushPromises();
    expect(wrapper.find('.elite-detail').exists()).toBe(false);
    api(wrapper).back(); await flushPromises();
    expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('');
    await wrapper.get('.elite-class-button').trigger('click');
    api(wrapper).back(); await flushPromises();
    expect(wrapper.find('.elite-class-list').exists()).toBe(false);
    expect(wrapper.find('.elite-panel').exists()).toBe(true);
    api(wrapper).back(); await flushPromises();
    expect(wrapper.find('.elite-panel').exists()).toBe(false);
    wrapper.unmount();
  });
  it("opens from the Build Library without the World Map", async () => {
    const wrapper = await planner();
    await wrapper.setProps({ view: { ...eliteFixtureView(), world: null } });
    expect(wrapper.find('.elite-panel').exists()).toBe(false);
    api(wrapper).find(skillNamed('Restore Condition').id); await flushPromises();
    expect(wrapper.get('.elite-detail').text()).toContain('Restore Condition');
    wrapper.unmount();
  });
  it("lists a boss without a known position but never marks it at zero", async () => {
    const missing = ELITE_LOCATIONS.find((entry) => entry.boss === 'Reaper of Agony')!;
    expect(missing.points).toEqual([]);
    const wrapper = await planner(host(), createSkillCatalogue([...ELITE_FIXTURE_SKILLS,
      { ...ELITE_FIXTURE_SKILLS[0]!, id: skillId(missing.skillId), name: 'Missing position' }]));
    api(wrapper).find(missing.skillId); await flushPromises();
    expect(wrapper.get('.elite-detail').text()).toContain('Reaper of Agony');
    expect(scene().world.some(marker => marker.locationId === missing.id)).toBe(false);
    wrapper.unmount();
  });
});

describe("map markers", () => {
  it("opens one skill, or the list of skills that share a marker", async () => {
    const wrapper = await planner();
    await wrapper.get('[aria-label="Hide Elite skills"]').trigger('click');
    const barrage = ELITE_LOCATIONS.find(entry => entry.skillId === skillNamed('Barrage').id)!;
    api(wrapper).pointer(hitOn('world', lissah, barrage)); await flushPromises();
    expect(wrapper.get('[role="tooltip"]').text()).toContain('2 skills here');
    api(wrapper).activate(hitOn('world', lissah, barrage)); await flushPromises();
    expect(rows(wrapper).sort()).toEqual(['Barrage', 'Eviscerate']);
    api(wrapper).activate(hitOn('world', lissah)); await flushPromises();
    expect(wrapper.get('.elite-boss').text()).toContain('Lissah');
    api(wrapper).back(); await flushPromises();
    expect(rows(wrapper)).toHaveLength(2);
    wrapper.unmount();
  });
  it("marks on the Mission Map what is still needed here, whatever the planner shows", async () => {
    const wrapper = await planner();
    await wrapper.get('input[type="search"]').setValue('Hundred Blades');
    await wrapper.setProps({ view: eliteFixtureView(true) });
    const jormungand = ELITE_LOCATIONS.find(entry => entry.boss === 'Jormungand' && entry.mapId === lissah.mapId)!;
    expect(ids(scene().mission).sort()).toEqual([lissah.id, jormungand.id].sort());
    expect(wrapper.get('.elite-legend').text()).toContain('Eviscerate');
    await wrapper.setProps({ view: eliteFixtureView(true, false, true) });
    expect(ids(scene().mission)).toEqual([jormungand.id]);
    expect(wrapper.get('.elite-legend').text()).not.toContain('Eviscerate');
    await wrapper.setProps({ view: { ...eliteFixtureView(true, false, true), observation: { status: 'waiting' } } });
    expect(ids(scene().mission)).toContain(lissah.id);
    await wrapper.setProps({ view: eliteFixtureView(true, false, false, 2, false) });
    expect(scene().mission).toEqual([]);
    expect(wrapper.find('.elite-legend').exists()).toBe(false);
    const view = eliteFixtureView(true);
    await wrapper.setProps({ view: { ...view, mission: { box: view.mission!.box, transform: null } } });
    expect(scene().mission).toEqual([]);
    wrapper.unmount();
  });
});

describe("marker placing", () => {
  const surface = { box: { left: 0, top: 0, width: 400, height: 300 }, transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } };
  const at = (id: string, x: number, skill = lissah.skillId): EliteLocation => ({ ...lissah, id, skillId: skill, points: [[x, 80]] });
  it("joins markers that would cover each other, counts their skills, and keeps the target's place", () => {
    const placed = placeEliteMarkers(sceneOf([at('a', 80), at('same', 82), at('other', 90, 54), at('far', 180, 55)], 'other'), surface, 1, "world");
    expect(placed.map(marker => [marker.marker.locationId, marker.x, marker.count, [...marker.locationIds].sort()])).toEqual([
      ['far', 180, 1, ['far']], ['other', 90, 2, ['a', 'other', 'same']]]);
    expect(eliteMarkerAt(placed, 94, 82)?.marker.locationId).toBe('other');
    expect(eliteMarkerAt(placed, 130, 80)).toBeNull();
  });
  it("keeps the same groups during a pan, also at the edge of the map", () => {
    const markers = sceneOf([at('a', 80), at('b', 90, 54)]);
    const pan = (e: number) => placeEliteMarkers(markers, { ...surface, transform: { ...surface.transform, e } }, 1, "world");
    expect(pan(0)[0]!.count).toBe(2);
    expect(pan(-79.5)[0]!.count).toBe(2);
  });
  it("holds only the target at the edge", () => {
    const placed = placeEliteMarkers(sceneOf([at('gone', 900), at('goal', 950, 54)], 'goal'), surface);
    expect(placed.map(marker => [marker.marker.locationId, marker.outside])).toEqual([['goal', true]]);
  });
  it("joins one boss's positions by the shortest links, only while hovered or targeted", () => {
    const at = (key: string, x: number, y: number, extra: Partial<EliteSceneMarker> = {}): EliteSceneMarker => ({ key, locationId: "boss", skillId: 1, mapId: 1,
      mapX: x, mapY: y, iconUrl: null, emphasis: "match", hovered: false, captured: false, position: null, ...extra });
    expect(eliteSpawnLinks([at("a", 0, 0), at("b", 10, 0)])).toEqual([]);
    const links = eliteSpawnLinks([at("a", 0, 0, { hovered: true }), at("c", 100, 0, { hovered: true }), at("b", 50, 0, { hovered: true })]);
    expect(links.map(link => [link.from[0], link.to[0]])).toEqual([[0, 50], [50, 100]]);
    expect(eliteSpawnLinks([at("a", 0, 0, { emphasis: "target" }), at("b", 0, 30, { emphasis: "target" })])[0]).toMatchObject({ hovered: false });
  });
  it("dots the whole loop of a patrolling boss, only while hovered or targeted", () => {
    const [marker] = sceneOf([at('guard', 0)]);
    const guard = { ...marker!, mapX: 0, mapY: 0, loop: [[0, 0], [100, 0], [100, 100], [0, 100]] as const };
    expect(eliteDots([guard], 1, 1, 18)).toEqual([]);
    const dots = eliteDots([{ ...guard, hovered: true }], 1, 1, 18);
    expect(dots).toHaveLength(40);
    expect(dots.every(dot => dot.x === 0 || dot.x === 100 || dot.y === 0 || dot.y === 100)).toBe(true);
    expect(dots.every(dot => Math.hypot(dot.x, dot.y) > 18)).toBe(true);
  });
  it("grows markers with the game's zoom in tenths and never beyond 1.8×", () => {
    expect([0, 0.5, 1, 7, Number.NaN].map(eliteZoomGrowth)).toEqual([1, 1.4, 1.8, 1.8, 1]);
  });
});

describe("elite map pointer", () => {
  const surface = { box: { left: 10, top: 20, width: 400, height: 300 }, transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } };
  const placed = placeEliteMarkers(sceneOf([{ ...lissah, id: 'a', points: [[100, 100]] as const }]), surface);
  function install(owns: () => boolean) {
    const game = document.createElement('canvas'); document.body.append(game);
    const hover = vi.fn(); const activate = vi.fn(); const reached = vi.fn();
    game.addEventListener('pointerdown', reached); game.addEventListener('pointermove', reached);
    const pointer = installEliteMapPointer({ view: window, accepts: target => target === game,
      surfaces: () => [{ name: 'mission', box: surface.box, placed, ownsPointer: owns }], hover, activate });
    const send = (type: string, x: number, y: number) => {
      const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, isPrimary: true });
      game.dispatchEvent(event); return event;
    };
    return { game, hover, activate, reached, pointer, send };
  }
  it("lets every move reach the game and claims only a press on a marker the map owns", () => {
    const { game, hover, activate, reached, pointer, send } = install(() => true);
    send('pointermove', 110, 120);
    expect(hover).toHaveBeenLastCalledWith(expect.objectContaining({ surface: 'mission', locationIds: ['a'], x: 110, y: 120 }));
    expect(reached).toHaveBeenCalledTimes(1);
    const press = send('pointerdown', 110, 120);
    expect(press.defaultPrevented).toBe(true);
    expect(reached).toHaveBeenCalledTimes(1);
    send('pointerup', 110, 120);
    expect(activate).toHaveBeenCalledTimes(1);
    send('pointermove', 300, 300);
    expect(hover).toHaveBeenLastCalledWith(null);
    expect(send('pointerdown', 300, 300).defaultPrevented).toBe(false);
    expect(reached).toHaveBeenCalledTimes(3);
    pointer.dispose(); game.remove();
  });
  it("never carries a claimed press past a lost window", () => {
    const { game, activate, pointer, send } = install(() => true);
    send('pointermove', 110, 120);
    expect(send('pointerdown', 110, 120).defaultPrevented).toBe(true);
    window.dispatchEvent(new Event('blur'));
    const ui = document.createElement('button'); document.body.append(ui);
    const release = new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, isPrimary: true });
    const reached = vi.fn(); ui.addEventListener('pointerup', reached); ui.dispatchEvent(release);
    expect(reached).toHaveBeenCalledTimes(1);
    expect(activate).not.toHaveBeenCalled();
    pointer.dispose(); game.remove(); ui.remove();
  });
  it("leaves a covered marker to the game panel above it", () => {
    const { game, hover, activate, reached, pointer, send } = install(() => false);
    send('pointermove', 110, 120);
    expect(hover).not.toHaveBeenCalled();
    expect(send('pointerdown', 110, 120).defaultPrevented).toBe(false);
    send('pointerup', 110, 120);
    expect(activate).not.toHaveBeenCalled();
    expect(reached).toHaveBeenCalledTimes(2);
    pointer.dispose(); game.remove();
  });
});
