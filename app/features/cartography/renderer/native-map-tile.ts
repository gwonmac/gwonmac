/**
 * Anchors cached map artwork to world units with a margin around the viewport.
 * Native map matrices move that artwork every frame; only tile changes repaint,
 * and a zoom keeps the tile it has until it rests.
 */
import { CARTOGRAPHY_CELL_MAP_UNITS, type CartographyGridProjection, type CartographyCell,
  type CartographyRevealRadius } from "./cartography-grid-projection.js";

function tileAxis(scale: number, translation: number, pixels: number, paintScale: number) {
  const visibleStart = -translation / scale;
  const span = pixels / scale;
  // About 128–256 screen pixels per tile step keep panning away from texture
  // edges without allocating a second full-screen drawing surface every frame.
  const step = 2 ** Math.ceil(Math.log2(128 / paintScale));
  const start = (Math.floor(visibleStart / step) - 1) * step;
  const end = start + (Math.ceil(span / step) + 3) * step;
  return {start, end};
}

function worldRectangle(projection: CartographyGridProjection, left: number, top: number, right: number, bottom: number): CartographyGridProjection {
  const {a, d} = projection.transform;
  return {...projection, box: {left: 0, top: 0, width: (right - left) * a, height: (bottom - top) * d},
    transform: {a, b: 0, c: 0, d, e: -left * a, f: -top * d}, clip: {kind: "rectangle"},
    firstCellX: Math.floor(left / CARTOGRAPHY_CELL_MAP_UNITS), lastCellX: Math.ceil(right / CARTOGRAPHY_CELL_MAP_UNITS) - 1,
    firstCellY: Math.floor(top / CARTOGRAPHY_CELL_MAP_UNITS), lastCellY: Math.ceil(bottom / CARTOGRAPHY_CELL_MAP_UNITS) - 1,
  };
}

export function nativeMapTileProjection(projection: CartographyGridProjection): CartographyGridProjection {
  const {a, b, c, d, e, f} = projection.transform;
  if (b !== 0 || c !== 0 || a <= 0 || d <= 0) throw new Error("native map tile requires an axis-aligned map");
  // Native projection remains continuous during zoom. Raster detail changes
  // only at eighth-octave steps instead of uploading on every animation frame.
  const detail = (scale: number) => 2 ** (Math.round(Math.log2(scale) * 8) / 8);
  const paintA = detail(a); const paintD = detail(d);
  const x = tileAxis(a, e, projection.box.width, paintA); const y = tileAxis(d, f, projection.box.height, paintD);
  const tile = worldRectangle({...projection, transform: {...projection.transform, a: paintA, d: paintD}}, x.start, y.start, x.end, y.end);
  // Player motion cannot invalidate a viewport tile: current-cell inspection
  // is a separate small texture. The grid's diagnostics use this fixed origin.
  return {...tile, currentCell: {x: tile.firstCellX, y: tile.firstCellY}};
}

/** How long the scale must hold still before the artwork is painted sharp again. */
const ZOOM_REST_MS = 150;
/** Smaller scale changes are rounding noise of a moving map, not a zoom. */
const ZOOM_NOISE = 0.001;
/** Artwork stretched further than this looks wrong, even in motion. */
const MAX_ZOOM_STRETCH = 2;

function covers(tile: CartographyGridProjection, view: CartographyGridProjection): boolean {
  const inside = (tileScale: number, tileAt: number, tilePixels: number, scale: number, at: number, pixels: number) =>
    -at / scale >= -tileAt / tileScale && (pixels - at) / scale <= (tilePixels - tileAt) / tileScale;
  const {transform: t, box: tileBox} = tile; const {transform: v, box} = view;
  return inside(t.a, t.e, tileBox.width, v.a, v.e, box.width) && inside(t.d, t.f, tileBox.height, v.d, v.f, box.height);
}

/**
 * Chooses the tile of one map from frame to frame. Painting and copying a tile
 * costs tens of milliseconds in the game, so it must not happen while the map
 * moves. During a zoom the native matrix stretches the tile that is there.
 * When it no longer covers the view, or is stretched too far, the map shows no
 * artwork. The sharp tile follows once the zoom rests, where a pause is not seen.
 */
export function createNativeMapTile() {
  let tile: CartographyGridProjection | null = null;
  let scale = 0;
  let restsAt = 0;
  return Object.freeze({
    /** Null while a zoom leaves nothing worth drawing. */
    project(view: CartographyGridProjection, now: number): CartographyGridProjection | null {
      const current = view.transform.a;
      if (scale === 0) scale = current;
      if (Math.abs(current / scale - 1) > ZOOM_NOISE) { scale = current; restsAt = now + ZOOM_REST_MS; }
      if (now >= restsAt) tile = nativeMapTileProjection(view);
      else if (tile !== null && (!covers(tile, view) || current / tile.transform.a > MAX_ZOOM_STRETCH)) tile = null;
      return tile;
    },
    /** A closed map starts sharp when it opens again. */
    reset(): void { tile = null; scale = 0; restsAt = 0; },
  });
}

export function nativeMapHoverProjection(projection: CartographyGridProjection, cell: CartographyCell, radius: CartographyRevealRadius): CartographyGridProjection {
  const size = CARTOGRAPHY_CELL_MAP_UNITS;
  // Range inspections carry a corner badge; a plain cell hover needs only its casing.
  const margin = radius > 0 ? 18 : 6;
  const marginX = margin / projection.transform.a; const marginY = margin / projection.transform.d;
  return worldRectangle({...projection, currentCell: cell}, (cell.x - radius) * size - marginX, (cell.y - radius) * size - marginY,
    (cell.x + radius + 1) * size + marginX, (cell.y + radius + 1) * size + marginY);
}
