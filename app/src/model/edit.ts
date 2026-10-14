// Opérations d'édition sur une salle. Toutes pures : elles renvoient une nouvelle `Room` sans modifier l'entrée.
// Règles : les labels restent toujours uniques et consécutifs (1..N) ; toute modification de points passe une
// salle validée en « à vérifier » et une salle vide/ignorée en « manuel ».
import { pointInPolygon } from "../geometry/hit";
import { snake, type Direction, type Start } from "../numbering/snake";
import type { Room, RoomPoint, XY } from "./room";

export type NumberingPatch = Partial<Pick<Room["numbering"], "mode" | "start" | "direction" | "rows" | "center">>;

function afterPointEdit(room: Room): Room {
  if (room.status === "validated") return { ...room, status: "review" };
  if (room.status === "todo" || room.status === "skipped") return { ...room, status: "manual" };
  return room;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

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

export function setRoomArea(room: Room, area: XY[] | null): Room {
  return { ...room, roomArea: area };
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

/** Ids des places hors du contour de la salle (vide si pas de contour). */
export function pointsOutsideArea(room: Room): string[] {
  const area = room.roomArea;
  if (!area || area.length < 3) return [];
  return room.points.filter((p) => !pointInPolygon(p.x, p.y, area)).map((p) => p.id);
}

/** Tolérance de regroupement en rangée : 0,35 × petit côté du modèle détecté, sinon 0,35 × distance médiane au plus proche voisin. */
export function rowTolerance(room: Room): number {
  const det = room.detection as { model?: { short?: number } | null } | undefined;
  const short = det?.model?.short;
  if (typeof short === "number" && short > 0) return 0.35 * short;
  const pts = room.points;
  if (pts.length < 2) return 1;
  const nn = pts.map((p) => {
    let best = Infinity;
    for (const q of pts) if (q !== p) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
    return best;
  });
  nn.sort((a, b) => a - b);
  return Math.max(1, 0.35 * nn[Math.floor(nn.length / 2)]!);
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

export function deleteOutsideArea(room: Room): Room {
  return deletePoints(room, new Set(pointsOutsideArea(room)));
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

// --- Amphis (J5) : bancs et rangées courbes -----------------------------------------------------------------------

/**
 * Positions des places retenues le long d'un banc : `seats` sièges régulièrement répartis du centre du premier (a)
 * au centre du dernier (b), puis une place sur `stride` en partant du premier (9 sièges, stride 2 → 1,3,5,7,9).
 */
export function benchPositions(a: XY, b: XY, seats: number, stride: number): XY[] {
  if (!Number.isInteger(seats) || seats < 1) throw new Error(`nombre de sièges invalide : ${seats}`);
  if (!Number.isInteger(stride) || stride < 1) throw new Error(`pas invalide : ${stride}`);
  if (seats === 1) return [[a[0], a[1]]];
  const out: XY[] = [];
  for (let i = 0; i < seats; i += stride) out.push([a[0] + ((b[0] - a[0]) * i) / (seats - 1), a[1] + ((b[1] - a[1]) * i) / (seats - 1)]);
  return out;
}

/** Ajoute les places d'un banc (labels à la suite, source « manual ») et mémorise le modèle (bancs, pas). */
export function addBench(room: Room, a: XY, b: XY, seats: number, stride: number): { room: Room; ids: string[] } {
  const pos = benchPositions(a, b, seats, stride);
  let max = 0;
  for (const p of room.points) {
    const m = /^p(\d+)$/.exec(p.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  max = Math.max(max, room.points.length);
  const added: RoomPoint[] = pos.map(([x, y], i) => ({
    id: `p${max + 1 + i}`,
    x: clamp(x, 0, room.image.width),
    y: clamp(y, 0, room.image.height),
    label: room.points.length + 1 + i,
    source: "manual",
  }));
  const next = afterPointEdit({ ...room, points: [...room.points, ...added], seatModel: { kind: "bench", stride } });
  return { room: next, ids: added.map((p) => p.id) };
}

/** Cercle passant au mieux par les points (moindres carrés algébriques, méthode de Kåsa) ; null si alignés ou < 3 points. */
export function fitCircle(points: readonly XY[]): { center: XY; radius: number } | null {
  const n = points.length;
  if (n < 3) return null;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of points) {
    const u = x - mx;
    const v = y - my;
    suu += u * u; suv += u * v; svv += v * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9 * Math.max(1, suu * svv)) return null;
  const b1 = 0.5 * (suuu + suvv);
  const b2 = 0.5 * (svvv + svuu);
  const uc = (b1 * svv - b2 * suv) / det;
  const vc = (b2 * suu - b1 * suv) / det;
  const radius = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  return { center: [mx + uc, my + vc], radius };
}

/** Passe la salle en rangées courbes autour de `center` (règle complète d'un coup : jamais d'état invalide). */
export function setRadial(room: Room, center: XY, start: "inner" | "outer" = "inner"): Room {
  return { ...room, numbering: { ...room.numbering, rows: "radial", center, start } };
}

/** Repasse en rangées droites (côté de départ conservé s'il est valide, sinon à droite). */
export function setStraight(room: Room): Room {
  const start = room.numbering.start === "inner" || room.numbering.start === "outer" ? "right" : room.numbering.start;
  return setNumbering({ ...room, numbering: { ...room.numbering, rows: "straight", center: null, start } }, { start });
}
