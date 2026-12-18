// Cadre de transformation d'une sélection (outil « Transformer ») : rectangle éventuellement tourné, en coordonnées
// image, avec ses poignées. Tout est pur : les fonctions renvoient la transformation des points et le nouveau cadre.

export interface Frame {
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** radians, sens horaire à l'écran (y vers le bas) */
  angle: number;
}
export type XY = readonly [number, number];
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "rotate" | "inside";
export type Map2 = (x: number, y: number) => [number, number];

export const HANDLES: readonly Exclude<Handle, "rotate" | "inside">[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const SIGN: Record<string, XY> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};
const EPS = 1e-6;

/** Cadre droit englobant les points, avec une marge (image px) autour. */
export function frameOf(points: readonly { x: number; y: number }[], pad = 0): Frame {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x0 = Math.min(...xs) - pad;
  const x1 = Math.max(...xs) + pad;
  const y0 = Math.min(...ys) - pad;
  const y1 = Math.max(...ys) + pad;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, angle: 0 };
}

/** Image → repère du cadre (centre à l'origine, axes du cadre). */
export function toLocal(f: Frame, x: number, y: number): [number, number] {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  const dx = x - f.cx;
  const dy = y - f.cy;
  return [dx * c + dy * s, -dx * s + dy * c];
}

/** Repère du cadre → image. */
export function fromLocal(f: Frame, u: number, v: number): [number, number] {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return [f.cx + u * c - v * s, f.cy + u * s + v * c];
}

/** Position d'une poignée de redimensionnement, en repère du cadre. */
export function handleLocal(f: Frame, h: Exclude<Handle, "rotate" | "inside">): [number, number] {
  const [a, b] = SIGN[h]!;
  return [(a * f.w) / 2, (b * f.h) / 2];
}

/** Coins dans l'ordre nw, ne, se, sw (image). */
export function corners(f: Frame): [number, number][] {
  return (["nw", "ne", "se", "sw"] as const).map((h) => fromLocal(f, ...handleLocal(f, h)));
}

export interface ScaleOptions {
  /** coins : mêmes proportions (Maj) */
  uniform?: boolean;
  /** depuis le centre (Alt) au lieu du côté opposé */
  fromCenter?: boolean;
}

/**
 * Redimensionnement par une poignée amenée en (x, y) image : le côté (ou coin) opposé reste fixe, ou le centre avec
 * `fromCenter`. Les poignées de côté ne changent qu'une dimension. Une échelle négative retourne la sélection.
 */
export function scaleBy(f: Frame, handle: Exclude<Handle, "rotate" | "inside">, x: number, y: number, opts: ScaleOptions = {}):
  { map: Map2; frame: Frame; sx: number; sy: number } {
  const hl = handleLocal(f, handle);
  const anchor: [number, number] = opts.fromCenter ? [0, 0] : [-hl[0], -hl[1]];
  const [qu, qv] = toLocal(f, x, y);
  const [ku, kv] = SIGN[handle]!;
  const ratio = (q: number, h: number, a: number) => (Math.abs(h - a) < EPS ? 1 : (q - a) / (h - a));
  let sx = ku !== 0 ? ratio(qu, hl[0], anchor[0]) : 1;
  let sy = kv !== 0 ? ratio(qv, hl[1], anchor[1]) : 1;
  if (opts.uniform && ku !== 0 && kv !== 0) {
    const s = Math.abs(sx) >= Math.abs(sy) ? sx : sy;
    sx = s;
    sy = s;
  }
  const map: Map2 = (px, py) => {
    const [u, v] = toLocal(f, px, py);
    return fromLocal(f, anchor[0] + sx * (u - anchor[0]), anchor[1] + sy * (v - anchor[1]));
  };
  const [ncx, ncy] = fromLocal(f, anchor[0] * (1 - sx), anchor[1] * (1 - sy));
  return { map, sx, sy, frame: { cx: ncx, cy: ncy, w: Math.abs(f.w * sx), h: Math.abs(f.h * sy), angle: f.angle } };
}

/**
 * Rotation autour du centre du cadre, de l'angle balayé entre `from` et `to` (image). `snapDeg` : par pas (ex. 15).
 * Renvoie aussi l'angle total du cadre en degrés (−180 … 180).
 */
export function rotateBy(f: Frame, from: XY, to: XY, snapDeg = 0): { map: Map2; frame: Frame; deg: number } {
  let d = Math.atan2(to[1] - f.cy, to[0] - f.cx) - Math.atan2(from[1] - f.cy, from[0] - f.cx);
  if (snapDeg > 0) {
    const step = (snapDeg * Math.PI) / 180;
    d = Math.round(d / step) * step;
  }
  const c = Math.cos(d);
  const s = Math.sin(d);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const map: Map2 = (px, py) => {
    const dx = px - f.cx;
    const dy = py - f.cy;
    return [r3(f.cx + dx * c - dy * s), r3(f.cy + dx * s + dy * c)];
  };
  const angle = f.angle + d;
  const deg = ((((d * 180) / Math.PI) % 360) + 540) % 360 - 180;
  return { map, frame: { ...f, angle }, deg };
}

/** Translation (Maj : axe dominant). */
export function moveBy(f: Frame, dx: number, dy: number): { map: Map2; frame: Frame } {
  return { map: (x, y) => [x + dx, y + dy], frame: { ...f, cx: f.cx + dx, cy: f.cy + dy } };
}

/**
 * Poignée sous le pointeur, en coordonnées écran. `toScreen` convertit image → écran ; la poignée de rotation est à
 * `rotOffset` px au-dessus du milieu du côté haut (vers l'extérieur du cadre).
 */
export function hitHandle(f: Frame, sx: number, sy: number, toScreen: (x: number, y: number) => [number, number],
  radius = 9, rotOffset = 26): Handle | null {
  const rot = rotateHandleScreen(f, toScreen, rotOffset);
  if (Math.hypot(sx - rot[0], sy - rot[1]) <= radius) return "rotate";
  for (const h of HANDLES) {
    const [x, y] = toScreen(...fromLocal(f, ...handleLocal(f, h)));
    if (Math.hypot(sx - x, sy - y) <= radius) return h;
  }
  // dedans : polygone des coins à l'écran
  const poly = corners(f).map(([x, y]) => toScreen(x, y));
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > sy !== yj > sy && sx < ((xj - xi) * (sy - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside ? "inside" : null;
}

/** Position écran de la poignée de rotation. */
export function rotateHandleScreen(f: Frame, toScreen: (x: number, y: number) => [number, number], rotOffset = 26): [number, number] {
  const top = toScreen(...fromLocal(f, 0, -f.h / 2));
  const c = toScreen(f.cx, f.cy);
  // direction « haut » du cadre à l'écran
  const up = toScreen(...fromLocal(f, 0, -f.h / 2 - 1));
  let ux = up[0] - top[0];
  let uy = up[1] - top[1];
  const n = Math.hypot(ux, uy);
  if (n < EPS) {
    ux = top[0] - c[0];
    uy = top[1] - c[1];
  }
  const m = Math.hypot(ux, uy) || 1;
  return [top[0] + (ux / m) * rotOffset, top[1] + (uy / m) * rotOffset];
}

/** Curseur CSS pour une poignée, selon son orientation à l'écran. */
export function cursorFor(f: Frame, h: Handle, toScreen: (x: number, y: number) => [number, number]): string {
  if (h === "inside") return "move";
  if (h === "rotate") return "grab";
  const c = toScreen(f.cx, f.cy);
  const p = toScreen(...fromLocal(f, ...handleLocal(f, h)));
  const a = ((Math.atan2(p[1] - c[1], p[0] - c[0]) * 180) / Math.PI + 360) % 180; // 0..180
  if (a < 22.5 || a >= 157.5) return "ew-resize";
  if (a < 67.5) return "nwse-resize";
  if (a < 112.5) return "ns-resize";
  return "nesw-resize";
}
