// Réorganisation des places, sur une sélection : ordre (numéros) et disposition (positions).
// Toutes pures, comme edit.ts : nouvelle `Room` en sortie, l'entrée n'est pas modifiée ; les numéros restent uniques et
// consécutifs (1..N) ; toute modification repasse une salle « faite » en « à faire ». Une opération sans effet renvoie
// la salle telle quelle (même objet : pas d'étape d'annulation inutile).
import { snake, type Direction, type Start } from "../numbering/snake";
import { afterPointEdit, clamp, nextPointId, rowTolerance, setNumbering, setPositions, startFromLine, type NumberingPatch } from "./edit";
import type { Room, RoomPoint } from "./room";

export type Ids = ReadonlySet<string>;

// ------------------------------------------------------------------------------------------------------ ordre

/** Ids dans l'ordre de numérotation. */
export function orderOf(room: Room): string[] {
  return [...room.points].sort((a, b) => a.label - b.label).map((p) => p.id);
}

/** Numérote 1..N dans l'ordre donné (toutes les places, une seule fois chacune). */
export function withOrder(room: Room, order: readonly string[]): Room {
  if (order.length !== room.points.length || new Set(order).size !== order.length) throw new Error("ordre incomplet");
  const label = new Map(order.map((id, i) => [id, i + 1] as const));
  if (room.points.every((p) => label.get(p.id) === p.label)) return room;
  const points = room.points.map((p) => {
    const l = label.get(p.id);
    if (l === undefined) throw new Error(`place inconnue dans l'ordre : ${p.id}`);
    return l === p.label ? p : { ...p, label: l };
  });
  return afterPointEdit({ ...room, points, numbering: { ...room.numbering, mode: "manual" } });
}

function need(room: Room, ids: Ids, min: number, what = "places"): void {
  const known = room.points.filter((p) => ids.has(p.id)).length;
  if (known < min) throw new Error(`sélectionnez au moins ${min} ${what}`);
}

/** Inverse l'ordre des places sélectionnées entre elles (2 places : les échange). Les autres ne bougent pas. */
export function reverseOrder(room: Room, ids: Ids): Room {
  need(room, ids, 2);
  const order = orderOf(room);
  const slots = order.map((id, i) => (ids.has(id) ? i : -1)).filter((i) => i >= 0);
  const reversed = slots.map((i) => order[i]!).reverse();
  slots.forEach((slot, k) => (order[slot] = reversed[k]!));
  return withOrder(room, order);
}

/** Avance (delta = -1) ou recule (+1) chaque place sélectionnée d'un rang ; un groupe sélectionné se déplace d'un bloc. */
export function shiftOrder(room: Room, ids: Ids, delta: -1 | 1): Room {
  need(room, ids, 1, "place");
  const o = orderOf(room);
  if (delta < 0) {
    for (let i = 1; i < o.length; i++) if (ids.has(o[i]!) && !ids.has(o[i - 1]!)) [o[i - 1], o[i]] = [o[i]!, o[i - 1]!];
  } else {
    for (let i = o.length - 2; i >= 0; i--) if (ids.has(o[i]!) && !ids.has(o[i + 1]!)) [o[i], o[i + 1]] = [o[i + 1]!, o[i]!];
  }
  return withOrder(room, o);
}

/**
 * Déplace la sélection d'un bloc (ordre interne conservé) juste après la place n° `after` (0 = en tête,
 * Infinity = en fin). `after` est un numéro actuel, hors sélection.
 */
export function moveOrderAfter(room: Room, ids: Ids, after: number): Room {
  need(room, ids, 1, "place");
  const order = orderOf(room);
  const sel = order.filter((id) => ids.has(id));
  const rest = order.filter((id) => !ids.has(id));
  let at: number;
  if (after <= 0) at = 0;
  else if (after >= room.points.length || !Number.isFinite(after)) at = rest.length;
  else {
    const target = room.points.find((p) => p.label === after);
    if (!target) throw new Error(`pas de place n° ${after}`);
    if (ids.has(target.id)) throw new Error(`la place n° ${after} fait partie de la sélection`);
    at = rest.indexOf(target.id) + 1;
  }
  return withOrder(room, [...rest.slice(0, at), ...sel, ...rest.slice(at)]);
}

/** La place `id` devient n° 1 ; l'ordre tourne (la n° 1 actuelle suit la dernière). */
export function rotateOrderTo(room: Room, id: string): Room {
  const order = orderOf(room);
  const i = order.indexOf(id);
  if (i < 0) throw new Error("place inconnue");
  return withOrder(room, [...order.slice(i), ...order.slice(0, i)]);
}

/**
 * Renumérote la sélection en serpentin (règle de la salle : côté de départ, sens, rangées droites ou courbes) en lui
 * redonnant ses propres numéros : la sélection garde ses rangs dans l'ordre, seule sa répartition change.
 */
export function snakeSelection(room: Room, ids: Ids, rule?: NumberingPatch): Room {
  need(room, ids, 2);
  const sel = room.points.filter((p) => ids.has(p.id));
  const n = { ...room.numbering, ...rule };
  const rank = snake(sel, {
    start: n.start as Start,
    direction: n.direction as Direction,
    rows: n.rows,
    center: n.center,
    tol: rowTolerance(room),
  });
  // les rangs de la sélection dans l'ordre, remplis dans l'ordre du serpentin
  const order = orderOf(room);
  const slots = order.map((id, i) => (ids.has(id) ? i : -1)).filter((i) => i >= 0);
  const spatial = [...sel].sort((a, b) => rank[a.id]! - rank[b.id]!).map((p) => p.id);
  slots.forEach((slot, k) => (order[slot] = spatial[k]!));
  return withOrder(room, order);
}

const SIDE_CW: Record<string, Start> = { top: "right", right: "bottom", bottom: "left", left: "top" };
const SIDE_CCW: Record<string, Start> = { top: "left", left: "bottom", bottom: "right", right: "top" };

/**
 * Règle de numérotation actuelle de la sélection, lue sur ses places : coin de la n° 1 et sens de la 1 vers la 2
 * (même logique que l'outil « Ligne de départ »). Rangées droites seulement.
 */
export function selectionRule(room: Room, ids: Ids): Required<Pick<NumberingPatch, "start" | "direction">> {
  need(room, ids, 2);
  if (room.numbering.rows === "radial") throw new Error("rangées courbes : rotation de la numérotation non prise en charge");
  const sel = selected(room, ids).sort((a, b) => a.label - b.label);
  const [a, b] = [sel[0]!, sel[1]!];
  const sub: Room = { ...room, points: sel, numbering: { ...room.numbering, rows: "straight", center: null } };
  const rule = startFromLine(sub, [a.x, a.y], [b.x, b.y]);
  return { start: rule.start!, direction: rule.direction! };
}

/**
 * Tourne la NUMÉROTATION de la sélection d'un quart de tour (1 = sens horaire, -1 = antihoraire), sans bouger les
 * places : le motif en serpentin (coin de départ et sens) tourne, et la sélection est renumérotée avec ses propres
 * numéros. Si toute la salle est sélectionnée, la règle de la salle est mise à jour aussi.
 */
export function rotateNumbering(room: Room, ids: Ids, turn: 1 | -1): { room: Room; rule: Required<Pick<NumberingPatch, "start" | "direction">> } {
  const cur = selectionRule(room, ids);
  const columns = cur.start === "left" || cur.start === "right";
  const flip = turn > 0 ? columns : !columns; // sens du parcours : voir la rotation du vecteur (x, y) → (-y, x) ou (y, -x)
  const rule = {
    start: (turn > 0 ? SIDE_CW : SIDE_CCW)[cur.start]!,
    direction: (flip ? (cur.direction === "asc" ? "desc" : "asc") : cur.direction) as Direction,
  };
  const patch: NumberingPatch = { ...rule, rows: "straight", center: null };
  let out = snakeSelection(room, ids, patch);
  // toute la salle : la règle tournée devient la règle de la salle (et « Ligne de départ » repartira d'elle)
  if (out !== room && room.points.every((p) => ids.has(p.id))) {
    const numbering = setNumbering(out, patch).numbering;
    out = { ...out, numbering: { ...numbering, mode: "snake" } };
  }
  return { room: out, rule };
}

// ------------------------------------------------------------------------------------------------ disposition

function selected(room: Room, ids: Ids): RoomPoint[] {
  return room.points.filter((p) => ids.has(p.id));
}

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Aligne la sélection sur une même ligne (« h » : même y) ou colonne (« v » : même x), à la médiane. */
export function alignSelection(room: Room, ids: Ids, axis: "h" | "v"): Room {
  need(room, ids, 2);
  const sel = selected(room, ids);
  const m = median(sel.map((p) => (axis === "h" ? p.y : p.x)));
  const pos = new Map<string, readonly [number, number]>();
  for (const p of sel) if ((axis === "h" ? p.y : p.x) !== m) pos.set(p.id, axis === "h" ? [p.x, m] : [m, p.y]);
  return setPositions(room, pos);
}

/**
 * Groupes de valeurs proches (écart ≤ `tol` entre voisines une fois triées) : rangées (y) ou colonnes (x).
 * Renvoie, pour chaque id, la médiane de son groupe, et le nombre de groupes.
 */
function snapGroups(points: readonly RoomPoint[], key: (p: RoomPoint) => number, tol: number): { value: Map<string, number>; count: number } {
  const sorted = [...points].sort((a, b) => key(a) - key(b));
  const groups: RoomPoint[][] = [];
  for (const p of sorted) {
    const g = groups[groups.length - 1];
    if (g && key(p) - key(g[g.length - 1]!) <= tol) g.push(p);
    else groups.push([p]);
  }
  const value = new Map<string, number>();
  for (const g of groups) {
    const m = median(g.map(key));
    for (const p of g) value.set(p.id, m);
  }
  return { value, count: groups.length };
}

/** Rangées × colonnes que formerait « aligner en grille » (pour le message). */
export function gridShape(room: Room, ids: Ids): { rows: number; cols: number } {
  const sel = selected(room, ids);
  const tol = rowTolerance(room);
  return { rows: snapGroups(sel, (p) => p.y, tol).count, cols: snapGroups(sel, (p) => p.x, tol).count };
}

/**
 * Aligne la sélection sur une grille : les places de même rangée (y proches, à la tolérance de rangée de la salle)
 * prennent le même y, celles de même colonne le même x (médianes). Les écarts entre rangées et colonnes ne changent pas.
 */
export function alignGrid(room: Room, ids: Ids): Room {
  need(room, ids, 2);
  const sel = selected(room, ids);
  const tol = rowTolerance(room);
  const ys = snapGroups(sel, (p) => p.y, tol).value;
  const xs = snapGroups(sel, (p) => p.x, tol).value;
  const pos = new Map<string, readonly [number, number]>();
  for (const p of sel) {
    const x = xs.get(p.id)!;
    const y = ys.get(p.id)!;
    if (x !== p.x || y !== p.y) pos.set(p.id, [x, y]);
  }
  return setPositions(room, pos);
}

/**
 * Répartit la sélection à intervalles réguliers. « h » / « v » : entre les deux extrêmes en x / en y (l'autre coordonnée
 * ne change pas). « line » : sur le segment allant de la place de plus petit numéro à celle de plus grand, dans l'ordre
 * des numéros.
 */
export function distributeSelection(room: Room, ids: Ids, mode: "h" | "v" | "line"): Room {
  need(room, ids, 3);
  const sel = selected(room, ids);
  const pos = new Map<string, readonly [number, number]>();
  if (mode === "line") {
    const s = [...sel].sort((a, b) => a.label - b.label);
    const a = s[0]!;
    const b = s[s.length - 1]!;
    s.forEach((p, i) => {
      const t = i / (s.length - 1);
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      if (x !== p.x || y !== p.y) pos.set(p.id, [x, y]);
    });
  } else {
    const key = (p: RoomPoint) => (mode === "h" ? p.x : p.y);
    const s = [...sel].sort((a, b) => key(a) - key(b) || a.label - b.label);
    const lo = key(s[0]!);
    const hi = key(s[s.length - 1]!);
    s.forEach((p, i) => {
      const v = lo + ((hi - lo) * i) / (s.length - 1);
      if (v !== key(p)) pos.set(p.id, mode === "h" ? [v, p.y] : [p.x, v]);
    });
  }
  return setPositions(room, pos);
}

/** Retourne la sélection dans son cadre : « h » = gauche ↔ droite, « v » = haut ↔ bas. Les numéros suivent les places. */
export function mirrorSelection(room: Room, ids: Ids, axis: "h" | "v"): Room {
  need(room, ids, 2);
  const sel = selected(room, ids);
  const xs = sel.map((p) => p.x);
  const ys = sel.map((p) => p.y);
  const sx = Math.min(...xs) + Math.max(...xs);
  const sy = Math.min(...ys) + Math.max(...ys);
  const pos = new Map<string, readonly [number, number]>();
  for (const p of sel) pos.set(p.id, axis === "h" ? [sx - p.x, p.y] : [p.x, sy - p.y]);
  return setPositions(room, pos);
}

/** Applique une transformation de points (outil « Transformer » : redimensionner, tourner, déplacer) à la sélection. */
export function transformSelection(room: Room, ids: Ids, map: (x: number, y: number) => readonly [number, number]): Room {
  const pos = new Map<string, readonly [number, number]>();
  for (const p of selected(room, ids)) {
    const [x, y] = map(p.x, p.y);
    if (x !== p.x || y !== p.y) pos.set(p.id, [x, y]);
  }
  return setPositions(room, pos);
}

/**
 * Duplique la sélection décalée de (dx, dy) : nouvelles places (saisies à la main) numérotées à la suite des
 * dernières, dans l'ordre des originales.
 */
export function duplicateSelection(room: Room, ids: Ids, dx: number, dy: number): { room: Room; ids: string[] } {
  need(room, ids, 1, "place");
  const sel = selected(room, ids).sort((a, b) => a.label - b.label);
  let next = Number(nextPointId(room).slice(1));
  const n = room.points.length;
  const added: RoomPoint[] = sel.map((p, i) => ({
    id: `p${next++}`,
    x: clamp(p.x + dx, 0, room.image.width),
    y: clamp(p.y + dy, 0, room.image.height),
    label: n + 1 + i,
    source: "manual",
  }));
  return { room: afterPointEdit({ ...room, points: [...room.points, ...added] }), ids: added.map((p) => p.id) };
}

// ---------------------------------------------------------------------------------------------------- sélection

/** « 5-12, 20 ; 30–32 » → numéros. Les numéros hors 1..max sont signalés par une erreur. */
export function parseLabels(text: string, max: number): number[] {
  const out = new Set<number>();
  const parts = text.split(/[,;\s]+/).filter(Boolean);
  if (parts.length === 0) throw new Error("indiquez des numéros, par ex. 5-12, 20");
  for (const part of parts) {
    const m = /^(\d+)(?:[-–](\d+))?$/.exec(part);
    if (!m) throw new Error(`« ${part} » : numéro ou plage attendu (ex. 5-12)`);
    let a = Number(m[1]);
    let b = m[2] === undefined ? a : Number(m[2]);
    if (a > b) [a, b] = [b, a];
    if (a < 1 || b > max) throw new Error(`« ${part} » : hors de 1–${max}`);
    for (let l = a; l <= b; l++) out.add(l);
  }
  return [...out].sort((x, y) => x - y);
}

export function idsForLabels(room: Room, labels: readonly number[]): string[] {
  const want = new Set(labels);
  return room.points.filter((p) => want.has(p.label)).map((p) => p.id);
}
