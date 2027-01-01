/**
 * Owns how the walking route looks on every map surface: one yellow line with a dark casing.
 * Solid is ground the player can walk; dotted is a direction only. A ring marks the player's own
 * point, and a dot each exit on the way. The Compass texture paints it through `paintRoute`; the
 * Mission Map and World Map compose the canvas of `createRouteLayer`.
 */
import type { CartographyGridProjection } from "./cartography-grid-projection.js";
import type { MapPainterImage } from "./native-map-graphics-layer.js";

// Okabe-Ito yellow: apart from the Compass range colours (the rest of that
// palette), the amber and orange exploration markers, and the cyan and magenta
// hover, and readable for colour-blind players. The casing is the Compass
// ranges' own, so the line holds against bright and dark map art.
export const ROUTE_LINE_COLOR = "#F0E442";
export const ROUTE_CASING_COLOR = "#050709";

/** What one surface draws, in continent map units, with the version that names it. */
export type RouteDrawing = Readonly<{
  version: string;
  /** x, y per corner of the way the player can walk; empty without one. */
  solid: Float32Array;
  /** x, y per corner of the direction; empty without one. */
  dotted: Float32Array;
  /** The exits on the way. */
  stops: readonly Readonly<{ x: number; y: number }>[];
  /** The player's own point. */
  ring: Readonly<{ x: number; y: number }> | null;
}>;

/** Map units to canvas pixels: x' = a·x + e, y' = d·y + f. */
export type RouteTransform = Readonly<{ a: number; d: number; e: number; f: number }>;

/** The line without its last part inside the circle, so it ends at the ring and not in it. */
function outside(line: readonly (readonly [number, number])[], centre: readonly [number, number], radius: number): readonly (readonly [number, number])[] {
  const away = ([x, y]: readonly [number, number]): number => Math.hypot(x - centre[0], y - centre[1]);
  let count = line.length;
  while (count > 0 && away(line[count - 1]!) < radius) count -= 1;
  if (count === 0 || count === line.length) return line.slice(0, count);
  let out = line[count - 1]!, inside = line[count]!;
  for (let step = 0; step < 12; step += 1) {
    const middle = [(out[0] + inside[0]) / 2, (out[1] + inside[1]) / 2] as const;
    if (away(middle) < radius) inside = middle; else out = middle;
  }
  return [...line.slice(0, count), out];
}

/** Paints `drawing` with lines `width` canvas pixels wide. */
export function paintRoute(context: CanvasRenderingContext2D, drawing: RouteDrawing, transform: RouteTransform, width: number): void {
  const at = ({ x, y }: Readonly<{ x: number; y: number }>): [number, number] => [transform.a * x + transform.e, transform.d * y + transform.f];
  const ring = drawing.ring === null ? null : at(drawing.ring);
  const radius = width * 3;
  const path = (points: Float32Array): Path2D => {
    const corners: [number, number][] = [];
    for (let corner = 0; corner < points.length; corner += 2) corners.push(at({ x: points[corner]!, y: points[corner + 1]! }));
    const line = new Path2D();
    (ring === null ? corners : outside(corners, ring, radius)).forEach(([x, y], index) => {
      if (index === 0) line.moveTo(x, y); else line.lineTo(x, y);
    });
    return line;
  };
  const solid = path(drawing.solid), dotted = path(drawing.dotted);
  const dots = [width * 0.1, width * 2.4];
  const circle = ([x, y]: readonly [number, number], size: number): void => { context.beginPath(); context.arc(x, y, size, 0, Math.PI * 2); };
  context.save();
  context.lineJoin = "round";
  context.lineCap = "round";
  // The casing runs under everything, so the yellow never meets the map art directly.
  context.strokeStyle = ROUTE_CASING_COLOR;
  context.lineWidth = width * 2;
  context.stroke(solid);
  context.setLineDash(dots);
  context.stroke(dotted);
  context.setLineDash([]);
  if (ring !== null) { circle(ring, radius); context.lineWidth = width * 2.5; context.stroke(); }
  context.strokeStyle = ROUTE_LINE_COLOR;
  context.lineWidth = width;
  context.stroke(solid);
  context.setLineDash(dots);
  context.stroke(dotted);
  context.setLineDash([]);
  if (ring !== null) { circle(ring, radius); context.stroke(); }
  context.strokeStyle = ROUTE_CASING_COLOR;
  context.fillStyle = ROUTE_LINE_COLOR;
  for (const stop of drawing.stops) { circle(at(stop), width * 1.8); context.stroke(); context.fill(); }
  context.restore();
}

export type RouteLayer = Readonly<{
  update(input: Readonly<{ projection: CartographyGridProjection; drawing: RouteDrawing }>): void;
  image(): MapPainterImage | null;
  hide(): void;
  dispose(): void;
}>;

/** A detached canvas over one native map tile, repainted only for a new drawing or tile. */
export function createRouteLayer(document: Document): RouteLayer {
  const canvas = document.createElement("canvas");
  let version = "";
  return Object.freeze({
    update({ projection, drawing }) {
      const { box, transform } = projection;
      const ratio = Math.min(document.defaultView?.devicePixelRatio ?? 1, 2048 / Math.max(box.width, box.height));
      const next = [drawing.version, ratio, box.width, box.height, transform.a, transform.d, transform.e, transform.f].join(":");
      if (next === version) return;
      const width = Math.max(1, Math.round(box.width * ratio));
      const height = Math.max(1, Math.round(box.height * ratio));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const context = canvas.getContext("2d");
      if (context === null) { version = ""; return; }
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, width, height);
      paintRoute(context, drawing, {
        a: transform.a * ratio, d: transform.d * ratio, e: transform.e * ratio, f: transform.f * ratio,
      }, 2.5 * ratio);
      version = next;
    },
    image: () => version === "" ? null : { canvas, version },
    hide() { version = ""; },
    dispose() { version = ""; canvas.width = 0; canvas.height = 0; },
  });
}
