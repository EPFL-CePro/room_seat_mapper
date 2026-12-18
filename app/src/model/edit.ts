// Opérations d'édition sur une salle. Toutes pures : elles renvoient une nouvelle `Room` sans modifier l'entrée.
// Règles : les labels restent toujours uniques et consécutifs (1..N) ; toute modification de points repasse une
// salle « faite » en « à faire ».
import { snake, type Direction, type Start } from "../numbering/snake";
import type { Room, RoomPoint, XY } from "./room";

export type NumberingPatch = Partial<Pick<Room["numbering"], "mode" | "start" | "direction" | "rows" | "center">>;

export function afterPointEdit(room: Room): Room {
  return room.status === "done" ? { ...room, status: "todo" } : room;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Relabellise 1..N en conservant l'ordre des labels actuels. */
function compact(points: RoomPoint[]): RoomPoint[] {
  const rank = new Map([...points].sort((a, b) => a.label - b.label).map((p, i) => [p.id, i + 1] as const));
  return points.map((p) => (rank.get(p.id) === p.label ? p : { ...p, label: rank.get(p.id)! }));
}

export function nextPointId(room: Room): string {
  let max = 0;
  for (const p of room.points) {
    const m = /^p(\d+)$/.exec(p.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `p${Math.max(max, room.points.length) + 1}`;
}

/** Ajoute un point manuel (clampé dans l'image) avec le label suivant. */
export function addPoint(room: Room, x: number, y: number): { room: Room; id: string } {
  const id = nextPointId(room);
  const p: RoomPoint = {
    id,
    x: clamp(x, 0, room.image.width),
    y: clamp(y, 0, room.image.height),
    label: room.points.length + 1,
    source: "manual",
  };
  return { room: afterPointEdit({ ...room, points: [...room.points, p] }), id };
}

/**
 * Insère des places manuelles numérotées `after + 1`, `after + 2`… (0 = en tête) ; les places de numéro > `after`
 * sont décalées d'autant. Les positions sont clampées dans l'image.
 */
export function insertPoints(room: Room, positions: readonly XY[], after: number): { room: Room; ids: string[] } {
  if (positions.length === 0) return { room, ids: [] };
  const n = positions.length;
  const first = Number(nextPointId(room).slice(1));
  const ids = positions.map((_, i) => `p${first + i}`);
  const added: RoomPoint[] = positions.map(([x, y], i) => ({
    id: ids[i]!,
    x: clamp(x, 0, room.image.width),
    y: clamp(y, 0, room.image.height),
    label: after + 1 + i,
    source: "manual",
  }));
  const shifted = room.points.map((p) => (p.label > after ? { ...p, label: p.label + n } : p));
  return { room: afterPointEdit({ ...room, points: compact([...shifted, ...added]) }), ids };
}

/**
 * Trou de la numérotation où tombe (x, y) : le numéro `k` des places consécutives k et k+1 entre lesquelles le point
 * s'intercale le mieux, si le détour par le point est faible (≤ `maxDetour` × leur distance) ; sinon null.
 */
export function gapAt(room: Room, x: number, y: number, maxDetour = 0.25): number | null {
  const byLabel = [...room.points].sort((a, b) => a.label - b.label);
  let best: { k: number; score: number } | null = null;
  for (let i = 0; i + 1 < byLabel.length; i++) {
    const a = byLabel[i]!;
    const b = byLabel[i + 1]!;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d === 0) continue;
    const score = (Math.hypot(x - a.x, y - a.y) + Math.hypot(b.x - x, b.y - y) - d) / d;
    if (score <= maxDetour && (!best || score < best.score)) best = { k: a.label, score };
  }
  return best?.k ?? null;
}

/** Écart habituel entre deux places voisines (médiane des distances au plus proche voisin). */
export function typicalSpacing(room: Room): number | null {
  const pts = room.points;
  if (pts.length < 2) return null;
  const nn = pts.map((p) => {
    let best = Infinity;
    for (const q of pts) if (q !== p) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
    return best;
  });
  nn.sort((a, b) => a - b);
  const m = nn[Math.floor(nn.length / 2)]!;
  return m > 0 ? m : null;
}

/**
 * Comble l'espace entre deux places : autant de places que l'écart habituel le permet (au moins une), régulièrement
 * espacées sur le segment, numérotées juste après la plus petite des deux.
 */
export function fillBetween(room: Room, idA: string, idB: string): { room: Room; ids: string[] } {
  const a = room.points.find((p) => p.id === idA);
  const b = room.points.find((p) => p.id === idB);
  if (!a || !b || a === b) throw new Error("sélectionnez deux places différentes");
  const [lo, hi] = a.label < b.label ? [a, b] : [b, a];
  const d = Math.hypot(hi.x - lo.x, hi.y - lo.y);
  const spacing = typicalSpacing(room);
  const n = spacing ? Math.max(1, Math.round(d / spacing) - 1) : 1;
  const positions: XY[] = Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / (n + 1);
    return [lo.x + (hi.x - lo.x) * t, lo.y + (hi.y - lo.y) * t];
  });
  return insertPoints(room, positions, lo.label);
}

/** Place chaque point listé à une position donnée (clampée) ; les déplacés deviennent « manual ». */
export function setPositions(room: Room, positions: ReadonlyMap<string, readonly [number, number]>): Room {
  if (positions.size === 0) return room;
  const points = room.points.map((p) => {
    const pos = positions.get(p.id);
    if (!pos) return p;
    return { ...p, x: clamp(pos[0], 0, room.image.width), y: clamp(pos[1], 0, room.image.height), source: "manual" as const };
  });
  return afterPointEdit({ ...room, points });
}

export function movePoints(room: Room, ids: ReadonlySet<string>, dx: number, dy: number): Room {
  const m = new Map<string, [number, number]>();
  for (const p of room.points) if (ids.has(p.id)) m.set(p.id, [p.x + dx, p.y + dy]);
  return setPositions(room, m);
}

export function deletePoints(room: Room, ids: ReadonlySet<string>): Room {
  if (![...ids].some((id) => room.points.some((p) => p.id === id))) return room;
  return afterPointEdit({ ...room, points: compact(room.points.filter((p) => !ids.has(p.id))) });
}

export function setStatus(room: Room, status: Room["status"]): Room {
  return room.status === status ? room : { ...room, status };
}

export function setNumbering(room: Room, patch: NumberingPatch): Room {
  const numbering = { ...room.numbering, ...patch };
  if (patch.start && patch.rows === undefined) {
    if (patch.start === "left" || patch.start === "right") numbering.axis = "columns";
    else if (patch.start === "top" || patch.start === "bottom") numbering.axis = "rows";
  }
  return { ...room, numbering };
}

/** Tolérance de regroupement en rangée : 0,35 × petit côté du modèle détecté, sinon 0,35 × distance médiane au plus proche voisin. */
export function rowTolerance(room: Room): number {
  const det = room.detection as { model?: { short?: number } | null } | undefined;
  const short = det?.model?.short;
  if (typeof short === "number" && short > 0) return 0.35 * short;
  const spacing = typicalSpacing(room);
  return spacing === null ? 1 : Math.max(1, 0.35 * spacing);
}

/** Renumérote toutes les places selon la règle de la salle (serpentin). Lève une erreur si la règle est incomplète. */
export function renumber(room: Room): Room {
  if (room.points.length === 0) return room;
  const n = room.numbering;
  const labels = snake(room.points, {
    start: n.start as Start,
    direction: n.direction as Direction,
    rows: n.rows,
    center: n.center,
    tol: rowTolerance(room),
  });
  const points = room.points.map((p) => (labels[p.id] === p.label ? p : { ...p, label: labels[p.id]! }));
  return points.every((p, i) => p === room.points[i]) ? room : afterPointEdit({ ...room, points, numbering: { ...n, mode: "snake" } });
}

// --- Numérotation guidée (J4) ----------------------------------------------------------------------------------

/**
 * Déduit côté de départ et sens d'une ligne tracée sur la 1re rangée, de `a` (départ) vers `b` (arrivée).
 * Rangées courbes : `inner`/`outer` selon la distance de la ligne au centre, sens = rotation autour du centre.
 * Ligne plutôt horizontale : rangées, côté haut/bas selon la moitié de l'ensemble des places où elle passe ;
 * plutôt verticale : colonnes, côté gauche/droite. Le sens est celui de la flèche (asc = x ou y croissant).
 */
export function startFromLine(room: Room, a: XY, b: XY): NumberingPatch {
  if (room.points.length === 0) throw new Error("aucune place à numéroter");
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (Math.hypot(dx, dy) < 1e-6) throw new Error("ligne de départ trop courte");
  const c = room.numbering.rows === "radial" ? room.numbering.center : null;
  if (c) {
    // rangées courbes : rangée la plus proche ou la plus éloignée du centre, sens = rotation de la flèche autour du centre
    const d = room.points.map((p) => Math.hypot(p.x - c[0], p.y - c[1]));
    const threshold = (Math.min(...d) + Math.max(...d)) / 2; // milieu entre la rangée la plus proche et la plus éloignée
    const mid = Math.hypot((a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1]);
    const cross = (a[0] - c[0]) * (b[1] - c[1]) - (a[1] - c[1]) * (b[0] - c[0]);
    return { rows: "radial", start: mid <= threshold ? "inner" : "outer", direction: cross >= 0 ? "asc" : "desc" };
  }
  const xs = room.points.map((p) => p.x);
  const ys = room.points.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { rows: "straight", center: null, start: (a[1] + b[1]) / 2 < cy ? "top" : "bottom", direction: dx >= 0 ? "asc" : "desc" };
  }
  return { rows: "straight", center: null, start: (a[0] + b[0]) / 2 < cx ? "left" : "right", direction: dy >= 0 ? "asc" : "desc" };
}

/** Une étape du mode « cliquer dans l'ordre » : une place existante, ou une nouvelle place à créer à cet endroit. */
export type OrderStep = { id: string } | { x: number; y: number };

/**
 * Applique l'ordre cliqué : les étapes reçoivent 1, 2, 3…, les places non cliquées suivent dans leur ordre actuel.
 * Les nouvelles places sont créées (source « manual », clampées dans l'image).
 */
export function applyClickOrder(room: Room, steps: readonly OrderStep[]): Room {
  if (steps.length === 0) return room;
  const known = new Set(room.points.map((p) => p.id));
  const used = new Set<string>();
  for (const s of steps) {
    if ("id" in s) {
      if (!known.has(s.id)) throw new Error(`place inconnue : ${s.id}`);
      if (used.has(s.id)) throw new Error(`place cliquée deux fois : ${s.id}`);
      used.add(s.id);
    }
  }
  const created: RoomPoint[] = [];
  const probe = { ...room };
  const labelOf = new Map<string, number>();
  steps.forEach((s, i) => {
    if ("id" in s) return void labelOf.set(s.id, i + 1);
    const id = nextPointId({ ...probe, points: [...room.points, ...created] } as Room);
    created.push({ id, x: clamp(s.x, 0, room.image.width), y: clamp(s.y, 0, room.image.height), label: i + 1, source: "manual" });
  });
  let next = steps.length + 1;
  const rest = room.points.filter((p) => !used.has(p.id)).sort((a, b) => a.label - b.label);
  for (const p of rest) labelOf.set(p.id, next++);
  const points = [
    ...room.points.map((p) => (labelOf.get(p.id) === p.label ? p : { ...p, label: labelOf.get(p.id)! })),
    ...created,
  ];
  const unchanged = created.length === 0 && points.every((p, i) => p === room.points[i]);
  return unchanged ? room : afterPointEdit({ ...room, points, numbering: { ...room.numbering, mode: "click-order" } });
}

/** Même plan à une autre résolution : proportions identiques à `tol` près (1 % par défaut). */
export function sameAspect(w0: number, h0: number, w1: number, h1: number, tol = 0.01): boolean {
  return Math.abs((w1 / w0) / (h1 / h0) - 1) <= tol;
}

/**
 * Adapte la salle à son image redimensionnée (ex. plan réexporté à une autre résolution) : toutes les coordonnées
 * (places, centre des rangées courbes, zones) sont mises à l'échelle et la taille de l'image est mise à jour.
 * Numéros, ordre et statut sont conservés : les places restent au même endroit sur le plan.
 */
export function rescaleRoom(room: Room, width: number, height: number): Room {
  const sx = width / room.image.width;
  const sy = height / room.image.height;
  const xy = ([x, y]: XY): XY => [clamp(x * sx, 0, width), clamp(y * sy, 0, height)];
  return {
    ...room,
    image: { ...room.image, width, height },
    points: room.points.map((p) => {
      const [x, y] = xy([p.x, p.y]);
      return { ...p, x, y };
    }),
    numbering: { ...room.numbering, center: room.numbering.center ? xy(room.numbering.center) : null },
    ...(room.zones ? { zones: room.zones.map((z) => ({ ...z, polygon: z.polygon.map(xy) })) } : {}),
  };
}

/** Commentaire libre de la salle ; vide = champ retiré du fichier. Ne change ni les places ni le statut. */
export function setComment(room: Room, text: string): Room {
  const comment = text.replace(/\s+$/, "");
  if ((room.comment ?? "") === comment) return room;
  const { comment: _old, ...rest } = room;
  return comment ? { ...rest, comment } : rest;
}
