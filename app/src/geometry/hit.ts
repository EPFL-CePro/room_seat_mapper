// Détection de clics et de sélections, en pixels écran (les rayons de saisie sont en pixels écran).
import { imageToScreen, type View } from "./view";

export interface HasXY {
  id: string;
  x: number;
  y: number;
}

/** Point le plus proche du curseur dans un rayon `radius` (px écran), ou null. */
export function nearestPoint<T extends HasXY>(view: View, pts: readonly T[], sx: number, sy: number, radius: number): T | null {
  let best: T | null = null;
  let bestD = radius * radius;
  for (const p of pts) {
    const [px, py] = imageToScreen(view, p.x, p.y);
    const d = (px - sx) ** 2 + (py - sy) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function normRect(ax: number, ay: number, bx: number, by: number): Rect {
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
}

/** Ids des points dont le centre (écran) est dans le rectangle écran. */
export function pointsInRect(view: View, pts: readonly HasXY[], r: Rect): string[] {
  return pts
    .filter((p) => {
      const [sx, sy] = imageToScreen(view, p.x, p.y);
      return sx >= r.x0 && sx <= r.x1 && sy >= r.y0 && sy <= r.y1;
    })
    .map((p) => p.id);
}

export type XY = readonly [number, number];

/** Point dans un polygone (règle pair/impair), coordonnées image. Bord inclus approximativement. */
export function pointInPolygon(x: number, y: number, poly: readonly XY[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSegment(px: number, py: number, a: XY, b: XY): { dist: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  return { dist: Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy)), t };
}

/** Sommet de polygone le plus proche (px écran), ou -1. */
export function nearestVertex(view: View, poly: readonly XY[], sx: number, sy: number, radius: number): number {
  let best = -1;
  let bestD = radius * radius;
  poly.forEach(([x, y], i) => {
    const [vx, vy] = imageToScreen(view, x, y);
    const d = (vx - sx) ** 2 + (vy - sy) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Arête la plus proche (px écran) : index de l'arête i→i+1 et position image du point projeté, ou null. */
export function nearestEdge(view: View, poly: readonly XY[], sx: number, sy: number, radius: number): { index: number; at: XY } | null {
  let best: { index: number; at: XY } | null = null;
  let bestD = radius;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const sa = imageToScreen(view, a[0], a[1]);
    const sb = imageToScreen(view, b[0], b[1]);
    const { dist, t } = distToSegment(sx, sy, sa, sb);
    if (dist <= bestD) {
      bestD = dist;
      best = { index: i, at: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] };
    }
  }
  return best;
}
