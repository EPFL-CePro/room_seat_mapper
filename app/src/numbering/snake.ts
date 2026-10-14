// Numérotation en serpentin par rangées (droites ou courbes) et sélection « une place sur N ».
// Fonctions pures. Doit donner exactement les mêmes résultats que room_seat_mapper/numbering.py :
// les cas de tests/vectors/numbering.json sont consommés par les deux.

export type Start = "right" | "left" | "top" | "bottom" | "inner" | "outer";
export type Direction = "asc" | "desc";
export type RowKind = "straight" | "radial";

export interface SeatPoint {
  id: string;
  x: number;
  y: number;
}

export interface SnakeOptions {
  start: Start;
  tol: number;
  direction?: Direction;
  rows?: RowKind;
  center?: readonly [number, number] | null;
}

const STRAIGHT_STARTS: readonly Start[] = ["right", "left", "top", "bottom"];
const RADIAL_STARTS: readonly Start[] = ["inner", "outer"];

/** Tolérance de regroupement en rangée : 0,35 × petite dimension du modèle (table ou siège). */
export function defaultTol(shortSide: number): number {
  return 0.35 * shortSide;
}

// Comparaison par unités de code, comme Python sur des ids ASCII.
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cmpPair(a: readonly [number, string], b: readonly [number, string]): number {
  return a[0] - b[0] || cmpStr(a[1], b[1]);
}

/** Regroupement 1D : une nouvelle rangée commence quand l'écart avec la valeur précédente dépasse `tol`. */
function cluster(keys: ReadonlyArray<readonly [number, string]>, tol: number): number[][] {
  const order = keys.map((_, i) => i).sort((i, j) => cmpPair(keys[i]!, keys[j]!));
  const groups: number[][] = [];
  let last: number | null = null;
  for (const i of order) {
    const k = keys[i]![0];
    if (last === null || k - last > tol) groups.push([]);
    groups[groups.length - 1]!.push(i);
    last = k;
  }
  return groups;
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Renvoie {id: label} (labels 1..N). Voir la docstring de `snake` dans numbering.py. */
export function snake(points: readonly SeatPoint[], opts: SnakeOptions): Record<string, number> {
  const { start, tol } = opts;
  const direction = opts.direction ?? "asc";
  const rows = opts.rows ?? "straight";
  const center = opts.center ?? null;

  if (direction !== "asc" && direction !== "desc") throw new Error(`direction inconnue : ${String(direction)}`);
  if (rows === "straight") {
    if (!STRAIGHT_STARTS.includes(start)) throw new Error(`start inconnu pour des rangées droites : ${start}`);
  } else if (rows === "radial") {
    if (!RADIAL_STARTS.includes(start)) throw new Error(`start inconnu pour des rangées courbes : ${start}`);
    if (center === null) throw new Error("rangées courbes : `center` requis");
  } else {
    throw new Error(`rows inconnu : ${String(rows)}`);
  }
  if (points.length === 0) return {};
  if (new Set(points.map((p) => p.id)).size !== points.length) throw new Error("ids de points non uniques");

  let key: number[];
  let inner: number[];
  let farFirst: boolean;
  if (rows === "straight") {
    const columns = start === "left" || start === "right";
    key = points.map((p) => (columns ? p.x : p.y));
    inner = points.map((p) => (columns ? p.y : p.x));
    farFirst = start === "right" || start === "bottom";
  } else {
    const [cx, cy] = center!;
    key = points.map((p) => Math.hypot(p.x - cx, p.y - cy));
    const ang = points.map((p) => Math.atan2(p.y - cy, p.x - cx));
    const ref = Math.atan2(
      ang.reduce((s, a) => s + Math.sin(a), 0),
      ang.reduce((s, a) => s + Math.cos(a), 0),
    );
    inner = ang.map((a) => wrap(a - ref));
    farFirst = start === "outer";
  }

  const groups = cluster(key.map((k, i) => [k, points[i]!.id] as const), tol);
  const lines = groups.map((g) =>
    [...g].sort((i, j) => inner[i]! - inner[j]! || cmpStr(points[i]!.id, points[j]!.id)),
  );
  const meanKey = groups.map((g) => g.reduce((s, i) => s + key[i]!, 0) / g.length);
  const order = lines.map((_, j) => j).sort((a, b) => (farFirst ? meanKey[b]! - meanKey[a]! : meanKey[a]! - meanKey[b]!));

  const labels: Record<string, number> = {};
  let n = 1;
  order.forEach((j, rank) => {
    const line = lines[j]!;
    const ascending = (direction === "asc") === (rank % 2 === 0);
    for (const i of ascending ? line : [...line].reverse()) labels[points[i]!.id] = n++;
  });
  return labels;
}

/** Une place sur `stride`, en partant de la 1re place de la table (9 → 1,3,5,7,9 ; 8 → 1,3,5,7). */
export function strideSelect<T>(tablePlaces: readonly T[], stride: number): T[] {
  if (!Number.isInteger(stride) || stride < 1) throw new Error(`stride invalide : ${String(stride)}`);
  return tablePlaces.filter((_, i) => i % stride === 0);
}
