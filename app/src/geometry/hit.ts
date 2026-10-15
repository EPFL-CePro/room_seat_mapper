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
