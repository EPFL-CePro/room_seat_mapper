import { describe, expect, it } from "vitest";
import {
  alignGrid, alignSelection, distributeSelection, duplicateSelection, gridShape, idsForLabels, mirrorSelection, moveOrderAfter, orderOf,
  parseLabels, reverseOrder, rotateNumbering, rotateOrderTo, selectionRule, shiftOrder, snakeSelection, withOrder,
} from "./arrange";
import { addPoint } from "./edit";
import { newRoom, validateRoom, type Room } from "./room";

/** Rangée de n places p1..pn (x = 100, 200, …), numérotées 1..n, salle « faite ». */
function row(n: number): Room {
  let r = newRoom("T", "T.jpg", 2000, 1000);
  for (let i = 1; i <= n; i++) r = addPoint(r, 100 * i, 100).room;
  return { ...r, status: "done", points: r.points.map((p) => ({ ...p, source: "auto" as const })) };
}
const ids = (...n: number[]) => new Set(n.map((i) => `p${i}`));
/** Numéros lus dans l'ordre des ids p1..pn. */
const labels = (r: Room) => [...r.points].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).map((p) => p.label);
const valid = (r: Room) => expect(validateRoom(r)).toEqual([]);

describe("ordre", () => {
  it("reverseOrder : la sélection s'inverse entre elle ; 2 places = échange", () => {
    const r = reverseOrder(row(6), ids(2, 3, 5));
    expect(labels(r)).toEqual([1, 5, 3, 4, 2, 6]);
    expect(labels(reverseOrder(row(4), ids(1, 4)))).toEqual([4, 2, 3, 1]);
    expect(labels(reverseOrder(row(4), ids(1, 2, 3, 4)))).toEqual([4, 3, 2, 1]);
    expect(r.status).toBe("todo");
    expect(r.numbering.mode).toBe("manual");
    valid(r);
    expect(() => reverseOrder(row(4), ids(1))).toThrow();
  });

  it("shiftOrder : d'un rang, un bloc bouge d'un bloc, bloqué au bord", () => {
    expect(labels(shiftOrder(row(5), ids(3), -1))).toEqual([1, 3, 2, 4, 5]);
    expect(labels(shiftOrder(row(5), ids(3, 4), -1))).toEqual([1, 4, 2, 3, 5]);
    expect(labels(shiftOrder(row(5), ids(3, 4), 1))).toEqual([1, 2, 4, 5, 3]);
    expect(labels(shiftOrder(row(5), ids(1, 3), -1))).toEqual([1, 3, 2, 4, 5]);
    const r = row(3);
    expect(shiftOrder(r, ids(1), -1)).toBe(r); // déjà en tête : rien
  });

  it("moveOrderAfter : en tête, en fin, après un numéro ; erreurs", () => {
    expect(labels(moveOrderAfter(row(5), ids(4, 5), 0))).toEqual([3, 4, 5, 1, 2]);
    expect(labels(moveOrderAfter(row(5), ids(1, 2), Infinity))).toEqual([4, 5, 1, 2, 3]);
    expect(labels(moveOrderAfter(row(6), ids(5, 6), 2))).toEqual([1, 2, 5, 6, 3, 4]);
    expect(labels(moveOrderAfter(row(6), ids(1), 4))).toEqual([4, 1, 2, 3, 5, 6]);
    expect(() => moveOrderAfter(row(5), ids(2, 3), 3)).toThrow(/sélection/);
  });

  it("rotateOrderTo : la place devient n° 1, l'ordre tourne", () => {
    expect(labels(rotateOrderTo(row(5), "p4"))).toEqual([3, 4, 5, 1, 2]);
    const r = row(3);
    expect(rotateOrderTo(r, "p1")).toBe(r);
  });

  it("snakeSelection : la sélection reprend ses numéros dans l'ordre du serpentin", () => {
    // 2 rangées de 3 (y = 100 et 200), numérotées dans le désordre
    let r = newRoom("T", "T.jpg", 1000, 1000);
    for (const [x, y] of [[100, 100], [200, 100], [300, 100], [100, 200], [200, 200], [300, 200]] as const) r = addPoint(r, x, y).room;
    r = withOrder(r, ["p6", "p2", "p4", "p1", "p5", "p3"]);
    r = { ...r, numbering: { ...r.numbering, start: "top", axis: "rows", direction: "asc", rows: "straight" } };
    const s = snakeSelection(r, ids(1, 2, 3, 4, 5, 6));
    expect(orderOf(s)).toEqual(["p1", "p2", "p3", "p6", "p5", "p4"]); // gauche→droite, puis retour
    valid(s);
    // sous-ensemble : seuls les numéros de la sélection sont redistribués
    const sub = snakeSelection(r, ids(1, 2, 3));
    expect(new Set(sub.points.filter((p) => ["p1", "p2", "p3"].includes(p.id)).map((p) => p.label)))
      .toEqual(new Set(r.points.filter((p) => ["p1", "p2", "p3"].includes(p.id)).map((p) => p.label)));
    expect(orderOf(sub).filter((id) => ["p1", "p2", "p3"].includes(id))).toEqual(["p1", "p2", "p3"]);
  });

  it("withOrder : rien ne change → même objet ; ordre incomplet refusé", () => {
    const r = row(3);
    expect(withOrder(r, ["p1", "p2", "p3"])).toBe(r);
    expect(() => withOrder(r, ["p1", "p2"])).toThrow();
  });
});

describe("disposition", () => {
  const scattered = (): Room => {
    let r = newRoom("T", "T.jpg", 1000, 1000);
    for (const [x, y] of [[100, 110], [220, 95], [290, 105], [400, 140]] as const) r = addPoint(r, x, y).room;
    return r;
  };
  const xy = (r: Room) => r.points.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]);

  it("alignSelection : même y (h) ou même x (v), à la médiane, places marquées manuelles", () => {
    const r = alignSelection(scattered(), ids(1, 2, 3, 4), "h");
    expect(new Set(r.points.map((p) => p.y))).toEqual(new Set([107.5]));
    expect(r.points.every((p) => p.source === "manual")).toBe(true);
    expect(new Set(alignSelection(scattered(), ids(1, 2), "v").points.slice(0, 2).map((p) => p.x)).size).toBe(1);
  });

  it("distributeSelection : h / v entre les extrêmes, line sur le segment dans l'ordre des numéros", () => {
    expect(xy(distributeSelection(scattered(), ids(1, 2, 3, 4), "h")).map(([x]) => x)).toEqual([100, 200, 300, 400]);
    const v = distributeSelection(scattered(), ids(1, 2, 3, 4), "v");
    expect(v.points.map((p) => p.y).sort((a, b) => a - b)).toEqual([95, 110, 125, 140]);
    expect(xy(distributeSelection(scattered(), ids(1, 2, 3, 4), "line"))).toEqual([[100, 110], [200, 120], [300, 130], [400, 140]]);
    expect(() => distributeSelection(scattered(), ids(1, 2), "h")).toThrow();
  });

  it("mirrorSelection : retourne dans le cadre de la sélection", () => {
    expect(xy(mirrorSelection(scattered(), ids(1, 4), "h"))).toEqual([[400, 110], [220, 95], [290, 105], [100, 140]]);
    expect(xy(mirrorSelection(scattered(), ids(1, 4), "v"))).toEqual([[100, 140], [220, 95], [290, 105], [400, 110]]);
  });

  it("duplicateSelection : copies décalées, numéros à la suite, dans l'image", () => {
    const { room, ids: added } = duplicateSelection(row(3), ids(3, 1), 0, 50);
    expect(added).toEqual(["p4", "p5"]);
    expect(room.points.slice(3).map((p) => [p.x, p.y, p.label, p.source])).toEqual([[100, 150, 4, "manual"], [300, 150, 5, "manual"]]);
    valid(room);
    expect(duplicateSelection(row(1), ids(1), 5000, 0).room.points[1]!.x).toBe(2000);
  });
});

describe("sélection par numéros", () => {
  it("parseLabels : plages, listes, espaces, tirets longs, erreurs", () => {
    expect(parseLabels("5-7, 2 ; 9–8", 10)).toEqual([2, 5, 6, 7, 8, 9]);
    expect(() => parseLabels("3-12", 10)).toThrow(/1–10/);
    expect(() => parseLabels("a", 10)).toThrow();
    expect(() => parseLabels("  ", 10)).toThrow();
  });
  it("idsForLabels", () => {
    expect(idsForLabels(reverseOrder(row(4), ids(1, 4)), [1])).toEqual(["p4"]);
  });
});

describe("aligner en grille", () => {
  it("chaque rangée prend un même y, chaque colonne un même x ; les écarts restent", () => {
    let r = newRoom("T", "T.jpg", 1000, 1000);
    // 2 rangées × 3 colonnes, légèrement de travers (± 6 px)
    for (const [x, y] of [[100, 103], [205, 97], [298, 100], [96, 200], [200, 206], [304, 199]] as const) r = addPoint(r, x, y).room;
    const all = ids(1, 2, 3, 4, 5, 6);
    expect(gridShape(r, all)).toEqual({ rows: 2, cols: 3 });
    const g = alignGrid(r, all);
    expect(g.points.map((p) => [p.x, p.y])).toEqual([[98, 100], [202.5, 100], [301, 100], [98, 200], [202.5, 200], [301, 200]]);
    expect(alignGrid(g, all)).toBe(g); // déjà en grille : rien
  });
  it("deux blocs décalés gardent leurs propres rangées", () => {
    let r = newRoom("T", "T.jpg", 1000, 1000);
    for (const [x, y] of [[100, 100], [200, 102], [600, 150], [700, 148]] as const) r = addPoint(r, x, y).room;
    expect(gridShape(r, ids(1, 2, 3, 4))).toEqual({ rows: 2, cols: 4 });
    expect(alignGrid(r, ids(1, 2, 3, 4)).points.map((p) => p.y)).toEqual([101, 101, 149, 149]);
  });
});


describe("rotation de la numérotation", () => {
  /** Grille 3 colonnes × 2 rangées (x = 100, 200, 300 ; y = 100, 200), numérotée par rangées depuis le haut-gauche. */
  const grid = (): Room => {
    let r = newRoom("T", "T.jpg", 1000, 1000);
    for (const [x, y] of [[100, 100], [200, 100], [300, 100], [300, 200], [200, 200], [100, 200]] as const) r = addPoint(r, x, y).room;
    return r;
  };
  /** n° → [x, y] dans l'ordre des numéros. */
  const path = (r: Room) => [...r.points].sort((a, b) => a.label - b.label).map((p) => [p.x, p.y]);
  const all = ids(1, 2, 3, 4, 5, 6);

  it("lit la règle sur les places : départ en haut, vers la droite", () => {
    expect(selectionRule(grid(), all)).toEqual({ start: "top", direction: "asc" });
  });

  it("↻ : départ à droite, vers le bas (colonne de droite, puis retour) ; places immobiles", () => {
    const { room, rule } = rotateNumbering(grid(), all, 1);
    expect(rule).toEqual({ start: "right", direction: "asc" });
    expect(path(room)).toEqual([[300, 100], [300, 200], [200, 200], [200, 100], [100, 100], [100, 200]]);
    expect(new Set(room.points.map((p) => `${p.x},${p.y}`))).toEqual(new Set(grid().points.map((p) => `${p.x},${p.y}`)));
    expect(room.numbering).toMatchObject({ start: "right", direction: "asc", axis: "columns", mode: "snake" });
    expect(room.points.every((p) => p.source === "auto" || p.source === "manual")).toBe(true);
    valid(room);
  });

  it("↺ : départ à gauche, vers le haut ; 4 quarts de tour reviennent au départ ; ↻ puis ↺ aussi", () => {
    expect(path(rotateNumbering(grid(), all, -1).room)).toEqual([[100, 200], [100, 100], [200, 100], [200, 200], [300, 200], [300, 100]]);
    let r = grid();
    for (let i = 0; i < 4; i++) r = rotateNumbering(r, all, 1).room;
    expect(path(r)).toEqual(path(grid()));
    expect(path(rotateNumbering(rotateNumbering(grid(), all, 1).room, all, -1).room)).toEqual(path(grid()));
  });

  it("sous-ensemble : garde ses numéros, le reste ne bouge pas, la règle de la salle non plus", () => {
    let r = grid();
    for (const [x, y] of [[600, 100], [700, 100]] as const) r = addPoint(r, x, y).room; // n° 7, 8 ailleurs
    const before = r.numbering;
    const out = rotateNumbering(r, all, 1).room;
    expect(out.points.filter((p) => p.label >= 7).map((p) => p.id)).toEqual(["p7", "p8"]);
    expect(out.numbering.start).toBe(before.start);
  });

  it("rangées courbes : refusé", () => {
    const r = { ...grid(), numbering: { ...grid().numbering, rows: "radial" as const, center: [0, 0] as [number, number] } };
    expect(() => rotateNumbering(r, all, 1)).toThrow(/courbes/);
  });
});
