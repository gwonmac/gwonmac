/**
 * Owns the Elite Skills marker scene shared by the planner, the native map
 * painter, and the offline fixture. Positions stay in map units until one map
 * surface places them, so pan and zoom never change what the planner chose.
 */
import type { EliteMapSurface } from "./elite-map.js";

export type EliteMapSurfaceName = "world" | "mission";
/** The boss to go for now, a skill on My list, or any other match. */
export type EliteMarkerEmphasis = "target" | "saved" | "match";
export type EliteSceneMarker = Readonly<{
  key: string; locationId: string; skillId: number; mapId: number;
  mapX: number; mapY: number; iconUrl: string | null;
  emphasis: EliteMarkerEmphasis; hovered: boolean;
  /** This character already learned the skill; the marker stays as progress. */
  captured: boolean;
  /** "2/4" when a boss spawns at one of several positions. */
  position: string | null;
  /** The loop a patrolling boss walks, in map units. */
  loop?: readonly (readonly [number, number])[];
}>;
export type EliteMarkerScene = Readonly<Record<EliteMapSurfaceName, readonly EliteSceneMarker[]>>;
export const EMPTY_ELITE_SCENE: EliteMarkerScene = Object.freeze({ world: Object.freeze([]), mission: Object.freeze([]) });

/** One drawn marker in surface-box pixels. Markers too close to tell apart share it. */
export type PlacedEliteMarker = Readonly<{
  x: number; y: number; size: number; marker: EliteSceneMarker;
  /** Every location it stands for, its own first. */
  locationIds: readonly string[];
  /** How many different skills it stands for; above one it carries the number. */
  count: number;
  outside: boolean;
}>;
/** A pointer on one placed marker, in viewport pixels. */
export type EliteMapHit = Readonly<{
  surface: EliteMapSurfaceName; locationIds: readonly string[]; x: number; y: number;
}>;

/** Screen sizes in CSS pixels. Emphasis stays readable without covering the map. */
export const ELITE_MARKER_SIZE: Readonly<Record<EliteMarkerEmphasis, number>> = Object.freeze({ target: 28, saved: 24, match: 18 });
export const ELITE_MARKER_HOVER_GROWTH = 4;
/** Markers grow with the game's own map zoom, up to this factor fully zoomed in. */
export const ELITE_MARKER_MAX_ZOOM_GROWTH = 1.8;
/**
 * Converts the game's normalized zoom (0 fully out, 1 fully in) to a marker
 * size factor in tenths, so a zoom animation repaints only a few times.
 */
export function eliteZoomGrowth(zoom: number): number {
  const t = Number.isFinite(zoom) ? Math.max(0, Math.min(1, zoom)) : 0;
  return Math.round((1 + (ELITE_MARKER_MAX_ZOOM_GROWTH - 1) * t) * 10) / 10;
}
/** Drawing follows the map zoom in sixteenth-octave steps: marker size stays within 2.2%. */
export const eliteScaleStep = (scale: number) => 2 ** (Math.round(Math.log2(scale) * 16) / 16);
const INSET = 16;
/** Copies of one skill in one area share a marker when they touch. */
const TOUCHING = 24;
/**
 * Different skills share a numbered marker below this distance. The World Map shows a whole
 * continent, so its markers pile up; on the Mission Map only bosses that share a spawn do.
 */
const CLUSTER: Readonly<Record<EliteMapSurfaceName, number>> = { world: 20, mission: 10 };
const ORDER: Readonly<Record<EliteMarkerEmphasis, number>> = { match: 0, saved: 1, target: 2 };
const rank = (marker: EliteSceneMarker) => ORDER[marker.emphasis] * 2 + Number(marker.hovered);

type Group = { readonly marker: EliteSceneMarker; readonly members: EliteSceneMarker[] };
const grouped = new WeakMap<readonly EliteSceneMarker[], { key: string; groups: readonly Group[] }>();
/**
 * Groups markers in map units at the stepped zoom, before any is cut off by the view. A pan
 * never regroups them, and the drawn marker and its click target always hold the same bosses.
 */
function group(markers: readonly EliteSceneMarker[], a: number, d: number, reach: number): readonly Group[] {
  const key = `${a}|${d}|${reach}`;
  const known = grouped.get(markers);
  if (known?.key === key) return known.groups;
  const parent = markers.map((_, index) => index);
  const root = (index: number): number => { while (parent[index] !== index) index = parent[index] = parent[parent[index]!]!; return index; };
  // A grid of touching-sized cells keeps this linear for a full continent of markers.
  const cells = new Map<string, number[]>();
  const cellOf = (item: EliteSceneMarker, dx: number, dy: number) =>
    `${item.skillId}|${item.mapId}|${Math.floor(item.mapX * a / TOUCHING) + dx}|${Math.floor(item.mapY * d / TOUCHING) + dy}`;
  const near = (left: EliteSceneMarker, right: EliteSceneMarker, distance: number) =>
    Math.abs(left.mapX - right.mapX) * a <= distance && Math.abs(left.mapY - right.mapY) * d <= distance;
  markers.forEach((item, index) => {
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) {
      for (const other of cells.get(cellOf(item, dx, dy)) ?? []) if (near(markers[other]!, item, TOUCHING)) parent[root(other)] = root(index);
    }
    const own = cellOf(item, 0, 0); cells.set(own, [...cells.get(own) ?? [], index]);
  });
  const same = new Map<number, EliteSceneMarker[]>();
  markers.forEach((item, index) => { const at = root(index); same.set(at, [...same.get(at) ?? [], item]); });
  const copies = [...same.values()].map((members) => ({ members, marker: members.reduce((best, next) => rank(next) > rank(best) ? next : best) }));
  // The strongest marker keeps its place; hovering must not regroup, so only emphasis decides.
  const groups: Group[] = [];
  for (const copy of copies.sort((left, right) => ORDER[right.marker.emphasis] - ORDER[left.marker.emphasis])) {
    const host = groups.find((entry) => near(entry.marker, copy.marker, reach));
    if (host) host.members.push(...copy.members); else groups.push({ marker: copy.marker, members: [...copy.members] });
  }
  grouped.set(markers, { key, groups });
  return groups;
}

/**
 * Projects markers onto one surface. Other markers leave with the box; only the
 * target stays near the edge, clamped inside it, and only its nearest point.
 * Later entries draw above earlier ones.
 */
export function placeEliteMarkers(
  markers: readonly EliteSceneMarker[], surface: EliteMapSurface, growth = 1, name: EliteMapSurfaceName = "mission",
): readonly PlacedEliteMarker[] {
  const { a, b, c, d, e, f } = surface.transform;
  const { width, height } = surface.box;
  if (width < INSET * 2 || height < INSET * 2) return [];
  const inside: PlacedEliteMarker[] = [];
  let edge: Readonly<{ placed: PlacedEliteMarker; distance: number }> | null = null;
  for (const { marker: own, members } of group(markers, eliteScaleStep(a), eliteScaleStep(d), CLUSTER[name] * growth)) {
    const hovered = members.some((member) => member.hovered);
    const marker = hovered === own.hovered ? own : { ...own, hovered };
    const px = a * marker.mapX + c * marker.mapY + e;
    const py = b * marker.mapX + d * marker.mapY + f;
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    const target = marker.emphasis === "target";
    const outside = target ? px < INSET || py < INSET || px > width - INSET || py > height - INSET
      : px < 0 || py < 0 || px > width || py > height;
    if (outside && !target) continue;
    const size = Math.round((ELITE_MARKER_SIZE[marker.emphasis] + (hovered ? ELITE_MARKER_HOVER_GROWTH : 0)) * growth);
    const placed = { x: outside ? Math.max(INSET, Math.min(width - INSET, px)) : px, y: outside ? Math.max(INSET, Math.min(height - INSET, py)) : py,
      size, marker, locationIds: [...new Set([marker.locationId, ...members.map((member) => member.locationId)])],
      count: new Set(members.map((member) => member.skillId)).size, outside };
    if (!outside) { inside.push(placed); continue; }
    // One edge arrow per target: several spawn points would stack invisible hit targets.
    const distance = Math.hypot(px - placed.x, py - placed.y);
    if (!edge || distance < edge.distance) edge = { placed, distance };
  }
  if (edge) inside.push(edge.placed);
  return inside.sort((left, right) => rank(left.marker) - rank(right.marker));
}

/** The topmost marker under a surface-box point. */
export function eliteMarkerAt(placed: readonly PlacedEliteMarker[], x: number, y: number): PlacedEliteMarker | null {
  return [...placed].reverse().find((marker) => Math.abs(marker.x - x) <= marker.size / 2 + 3 && Math.abs(marker.y - y) <= marker.size / 2 + 3) ?? null;
}

/** A connection between two possible spawn positions of one boss, in map units. */
export type EliteSpawnLink = Readonly<{ locationId: string; from: readonly [number, number]; to: readonly [number, number]; hovered: boolean }>;

/**
 * Joins the possible spawn positions of each hovered or targeted boss into one
 * tree of the shortest links, so they read as one hunt without zig-zags.
 */
export function eliteSpawnLinks(markers: readonly EliteSceneMarker[]): readonly EliteSpawnLink[] {
  const byLocation = new Map<string, EliteSceneMarker[]>();
  for (const marker of markers) {
    if (!marker.hovered && marker.emphasis !== "target") continue;
    byLocation.set(marker.locationId, [...byLocation.get(marker.locationId) ?? [], marker]);
  }
  const links: EliteSpawnLink[] = [];
  for (const [locationId, points] of byLocation) {
    if (points.length < 2) continue;
    // Prim's minimum spanning tree over a handful of points.
    const joined = [points[0]!]; const rest = points.slice(1);
    while (rest.length) {
      let best = { from: joined[0]!, index: 0, distance: Infinity };
      for (const from of joined) rest.forEach((to, index) => {
        const distance = Math.hypot(to.mapX - from.mapX, to.mapY - from.mapY);
        if (distance < best.distance) best = { from, index, distance };
      });
      const [to] = rest.splice(best.index, 1);
      links.push({ locationId, from: [best.from.mapX, best.from.mapY], to: [to!.mapX, to!.mapY], hovered: points.some(point => point.hovered) });
      joined.push(to!);
    }
  }
  return links;
}

const DOT_SPACING = 9;
/**
 * The dots that lead to a hovered or targeted boss, in map units: along the links between its possible
 * spawn positions, and around the loop it walks. `clear` keeps them off the icons, in pixels.
 */
export function eliteDots(markers: readonly EliteSceneMarker[], scaleX: number, scaleY: number, clear: number): readonly Readonly<{ x: number; y: number; hovered: boolean }>[] {
  const between = (from: readonly [number, number], to: readonly [number, number], t: number) => ({ x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t });
  const links = eliteSpawnLinks(markers).flatMap(({ from, to, hovered }) => {
    const length = Math.hypot((to[0] - from[0]) * scaleX, (to[1] - from[1]) * scaleY);
    const count = Math.max(0, Math.floor((length - clear * 2) / DOT_SPACING));
    return Array.from({ length: count }, (_, index) => ({ ...between(from, to, (clear + (index + 0.5) * ((length - clear * 2) / count)) / length), hovered }));
  });
  const loops = markers.filter((marker) => marker.loop && (marker.hovered || marker.emphasis === "target")).flatMap((marker) => {
    const dots: { x: number; y: number; hovered: boolean }[] = [];
    let left = DOT_SPACING;
    marker.loop!.forEach((from, index, loop) => {
      const to = loop[(index + 1) % loop.length]!;
      const length = Math.hypot((to[0] - from[0]) * scaleX, (to[1] - from[1]) * scaleY);
      let along = left;
      for (; along <= length; along += DOT_SPACING) dots.push({ ...between(from, to, along / length), hovered: marker.hovered });
      left = along - length;
    });
    return dots.filter((dot) => Math.hypot((dot.x - marker.mapX) * scaleX, (dot.y - marker.mapY) * scaleY) > clear);
  });
  return [...links, ...loops];
}
