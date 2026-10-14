import { describe, expect, it } from "vitest";
import { EditorSession } from "../editor/session";
import {
  addBench, addPoint, applyClickOrder, benchPositions, deleteOutsideArea, fitCircle, setRadial, setStraight, deletePoints, movePoints, nextPointId, pointsOutsideArea, renumber, rowTolerance,
  setNumbering, setPositions, setStatus, startFromLine,
} from "./edit";
import { newRoom, validateRoom, type Room } from "./room";

function grid(cols = 3, rows = 2, status: Room["status"] = "auto"): Room {
  const r = newRoom("T", "T.jpg", 1000, 800);
  r.status = status;
  r.points = [];
  let n = 1;
  for (let c = 0; c < cols; c++)
    for (let k = 0; k < rows; k++) r.points.push({ id: `p${n}`, x: 800 - c * 200 + (k % 2), y: 100 + k * 100, label: n++, source: "auto" });
  return r;
}
const labels = (r: Room) => Object.fromEntries(r.points.map((p) => [p.id, p.label]));

describe("ajout", () => {
  it("label suivant, source manuelle, positionné dans l'image", () => {
    const { room, id } = addPoint(grid(), 5000, -20);
    const p = room.points.find((q) => q.id === id)!;
    expect(p).toMatchObject({ x: 1000, y: 0, label: 7, source: "manual" });
    expect(validateRoom(room)).toEqual([]);
  });
  it("ids uniques même après suppression", () => {
    let r = grid();
    r = deletePoints(r, new Set(["p2"]));
    const { room, id } = addPoint(r, 1, 1);
    expect(new Set(room.points.map((p) => p.id)).size).toBe(room.points.length);
    expect(id).toBe("p7");
    expect(nextPointId(newRoom("X", "X.jpg", 10, 10))).toBe("p1");
  });
  it("ne modifie pas l'entrée", () => {
    const r = grid();
    const snapshot = JSON.stringify(r);
    addPoint(r, 1, 1);
    expect(JSON.stringify(r)).toBe(snapshot);
  });
});

describe("suppression", () => {
  it("compacte les labels 1..N en gardant l'ordre", () => {
    const r = deletePoints(grid(), new Set(["p2", "p4"]));
    expect(labels(r)).toEqual({ p1: 1, p3: 2, p5: 3, p6: 4 });
  });
  it("ids inconnus : même objet", () => {
    const r = grid();
    expect(deletePoints(r, new Set(["zz"]))).toBe(r);
  });
  it("supprimer tout laisse une salle valide", () => {
    const r = deletePoints(grid(), new Set(grid().points.map((p) => p.id)));
    expect(r.points).toEqual([]);
    expect(validateRoom(r)).toEqual([]);
  });
});

describe("déplacement", () => {
  it("déplace, clampe et marque manuel", () => {
    const r = movePoints(grid(), new Set(["p1"]), 500, -500);
    expect(r.points[0]).toMatchObject({ x: 1000, y: 0, source: "manual" });
    expect(r.points[1]!.source).toBe("auto");
  });
  it("setPositions vide : même objet", () => {
    const r = grid();
    expect(setPositions(r, new Map())).toBe(r);
  });
});

describe("statut après modification", () => {
  it("validé → à vérifier", () => expect(addPoint(grid(1, 1, "validated"), 1, 1).room.status).toBe("review"));
  it("à faire / ignoré → manuel", () => {
    expect(addPoint(grid(1, 1, "todo"), 1, 1).room.status).toBe("manual");
    expect(addPoint(grid(1, 1, "skipped"), 1, 1).room.status).toBe("manual");
  });
  it("auto reste auto", () => expect(addPoint(grid(), 1, 1).room.status).toBe("auto"));
  it("setStatus explicite", () => expect(setStatus(grid(), "validated").status).toBe("validated"));
});

describe("renumérotation", () => {
  it("serpentin colonnes depuis la droite, 1re colonne vers le bas", () => {
    let r = grid(3, 2);
    r = { ...r, points: r.points.map((p) => ({ ...p, label: 100 + p.label })) }; // labels mélangés
    r = setNumbering(r, { start: "right", direction: "asc" });
    const out = renumber(r);
    // colonne x≈800 : p1(y100), p2(y200) ; colonne 600 : p3,p4 inversée ; colonne 400 : p5,p6
    expect(labels(out)).toEqual({ p1: 1, p2: 2, p4: 3, p3: 4, p5: 5, p6: 6 });
    expect(validateRoom(out)).toEqual([]);
  });
  it("départ à gauche, sens inversé", () => {
    const out = renumber(setNumbering(grid(3, 2), { start: "left", direction: "desc" }));
    expect(labels(out)).toEqual({ p6: 1, p5: 2, p3: 3, p4: 4, p2: 5, p1: 6 });
  });
  it("setNumbering déduit l'axe du côté de départ", () => {
    expect(setNumbering(grid(), { start: "top" }).numbering.axis).toBe("rows");
    expect(setNumbering(grid(), { start: "left" }).numbering.axis).toBe("columns");
  });
  it("déjà numérotée : même objet", () => {
    const r = renumber(setNumbering(grid(3, 2), { start: "right" }));
    expect(renumber(r)).toBe(r);
  });
  it("règle incomplète : erreur explicite", () => {
    const r = setNumbering(grid(), { rows: "radial", start: "inner", center: null });
    expect(() => renumber(r)).toThrow(/center/);
  });
  it("tolérance : modèle détecté sinon voisinage", () => {
    const r = grid();
    expect(rowTolerance({ ...r, detection: { model: { long: 100, short: 40 } } })).toBeCloseTo(14);
    expect(rowTolerance(r)).toBeCloseTo(35, 0); // plus proche voisin ≈ 100 px
    expect(rowTolerance({ ...r, points: [] })).toBe(1);
  });
});

describe("contour", () => {
  it("places hors contour", () => {
    const r = { ...grid(), roomArea: [[0, 0], [500, 0], [500, 800], [0, 800]] as [number, number][] };
    expect(pointsOutsideArea(r).sort()).toEqual(["p1", "p2", "p3", "p4"]);
    expect(deleteOutsideArea(r).points.map((p) => p.id)).toEqual(["p5", "p6"]);
    expect(labels(deleteOutsideArea(r))).toEqual({ p5: 1, p6: 2 });
  });
  it("sans contour : rien n'est hors contour", () => expect(pointsOutsideArea(grid())).toEqual([]));
});

describe("EditorSession", () => {
  it("annuler/rétablir et indicateur de modifications", () => {
    const s = new EditorSession(grid());
    expect(s.dirty).toBe(false);
    s.apply((r) => addPoint(r, 10, 10).room);
    expect(s.dirty).toBe(true);
    expect(s.room.points).toHaveLength(7);
    s.undo();
    expect(s.dirty).toBe(false);
    s.redo();
    expect(s.room.points).toHaveLength(7);
    s.markSaved();
    expect(s.dirty).toBe(false);
    s.undo();
    expect(s.dirty).toBe(true);
  });
  it("glisser : une seule entrée d'historique", () => {
    const s = new EditorSession(grid());
    const base = s.room;
    s.beginDrag();
    for (const dx of [5, 10, 20]) s.dragTo((b) => movePoints(b, new Set(["p1"]), dx, 0), base);
    s.endDrag();
    expect(s.room.points[0]!.x).toBe(820 + 0);
    s.undo();
    expect(s.room.points[0]!.x).toBe(800);
    expect(s.canUndo).toBe(false);
  });
  it("la sélection ne garde pas les points supprimés", () => {
    const s = new EditorSession(grid());
    s.setSelection(["p1", "p2"]);
    s.apply((r) => deletePoints(r, new Set(["p1"])));
    expect([...s.selection]).toEqual(["p2"]);
    s.undo();
    expect([...s.selection]).toEqual(["p2"]);
  });
  it("notifie les écouteurs", () => {
    const s = new EditorSession(grid());
    let n = 0;
    const off = s.onChange(() => n++);
    s.apply((r) => setStatus(r, "review"));
    s.setSelection(["p1"]);
    off();
    s.undo();
    expect(n).toBe(2);
  });
});

describe("ligne de départ", () => {
  // grille 3 colonnes (x = 800, 600, 400) × 2 rangées (y = 100, 200)
  const r = grid();
  it("ligne verticale à droite, vers le bas", () => {
    expect(startFromLine(r, [790, 90], [790, 210])).toMatchObject({ start: "right", direction: "asc", rows: "straight" });
  });
  it("ligne verticale à gauche, vers le haut", () => {
    expect(startFromLine(r, [410, 210], [410, 90])).toMatchObject({ start: "left", direction: "desc" });
  });
  it("ligne horizontale en bas, vers la gauche", () => {
    expect(startFromLine(r, [820, 205], [380, 205])).toMatchObject({ start: "bottom", direction: "desc" });
  });
  it("ligne horizontale en haut, vers la droite", () => {
    expect(startFromLine(r, [380, 95], [820, 95])).toMatchObject({ start: "top", direction: "asc" });
  });
  it("ligne en diagonale : l'axe dominant l'emporte", () => {
    // dx = −90, dy = 30 → horizontale ; passe à y ≈ 115, dans la moitié haute des places
    expect(startFromLine(r, [790, 100], [700, 130])).toMatchObject({ start: "top", direction: "desc" });
  });
  it("cas d'erreur", () => {
    expect(() => startFromLine({ ...r, points: [] }, [0, 0], [10, 0])).toThrow(/aucune place/);
    expect(() => startFromLine(r, [5, 5], [5, 5])).toThrow(/trop courte/);
  });
  it("ligne puis renumérotation : la 1re rangée tracée reçoit les premiers numéros, dans le sens de la flèche", () => {
    const room = { ...grid(3, 2), points: grid(3, 2).points.map((p) => ({ ...p, label: 100 + p.label })) };
    const out = renumber(setNumbering(room, startFromLine(room, [820, 105], [380, 105]))); // rangée du haut, vers la gauche
    expect(out.numbering).toMatchObject({ start: "top", direction: "desc" });
    // rangée y≈100 : x = 800, 600, 400 → de droite à gauche = 1, 2, 3 ; rangée y≈200 en sens inverse
    expect(labels(out)).toEqual({ p1: 1, p3: 2, p5: 3, p6: 4, p4: 5, p2: 6 });
    expect(validateRoom(out)).toEqual([]);
  });
});

describe("cliquer dans l'ordre", () => {
  it("les places cliquées passent en tête, les autres suivent dans leur ordre", () => {
    const out = applyClickOrder(grid(), [{ id: "p4" }, { id: "p1" }]);
    expect(labels(out)).toEqual({ p4: 1, p1: 2, p2: 3, p3: 4, p5: 5, p6: 6 });
    expect(out.numbering.mode).toBe("click-order");
    expect(validateRoom(out)).toEqual([]);
  });
  it("toutes cliquées : numérotation exactement dans l'ordre des clics", () => {
    const ids = ["p6", "p5", "p4", "p3", "p2", "p1"];
    expect(labels(applyClickOrder(grid(), ids.map((id) => ({ id }))))).toEqual({ p6: 1, p5: 2, p4: 3, p3: 4, p2: 5, p1: 6 });
  });
  it("un clic dans le vide crée une place à la suite", () => {
    const out = applyClickOrder(grid(1, 2), [{ id: "p2" }, { x: 300, y: 5000 }, { id: "p1" }]);
    expect(out.points).toHaveLength(3);
    const created = out.points.find((p) => p.id === "p3")!;
    expect(created).toMatchObject({ x: 300, y: 800, label: 2, source: "manual" });
    expect(labels(out)).toEqual({ p1: 3, p2: 1, p3: 2 });
    expect(validateRoom(out)).toEqual([]);
  });
  it("plusieurs créations : ids distincts", () => {
    const out = applyClickOrder(grid(1, 1), [{ x: 1, y: 1 }, { x: 2, y: 2 }]);
    expect(new Set(out.points.map((p) => p.id)).size).toBe(3);
    expect(validateRoom(out)).toEqual([]);
  });
  it("aucune étape ou ordre déjà en place : même objet", () => {
    const r = grid();
    expect(applyClickOrder(r, [])).toBe(r);
    const same = applyClickOrder(r, [{ id: "p1" }, { id: "p2" }]);
    expect(applyClickOrder(same, [{ id: "p1" }, { id: "p2" }])).toBe(same);
  });
  it("erreurs : place inconnue ou doublon", () => {
    expect(() => applyClickOrder(grid(), [{ id: "zz" }])).toThrow(/inconnue/);
    expect(() => applyClickOrder(grid(), [{ id: "p1" }, { id: "p1" }])).toThrow(/deux fois/);
  });
  it("statut : une salle validée repasse à vérifier", () => {
    expect(applyClickOrder(grid(2, 2, "validated"), [{ id: "p2" }]).status).toBe("review");
  });
});

describe("bancs (amphis)", () => {
  it("9 sièges, une place sur deux : 5 places régulièrement espacées, extrémités comprises", () => {
    const pos = benchPositions([100, 50], [900, 50], 9, 2);
    expect(pos.map((p) => p[0])).toEqual([100, 300, 500, 700, 900]);
    expect(pos.every((p) => p[1] === 50)).toBe(true);
  });
  it("5 sièges, une place sur deux : 3 places (1,3,5)", () => {
    expect(benchPositions([0, 0], [400, 0], 5, 2).map((p) => p[0])).toEqual([0, 200, 400]);
  });
  it("nombre pair de sièges : on part du premier (8 → 1,3,5,7)", () => {
    expect(benchPositions([0, 0], [700, 0], 8, 2).map((p) => p[0])).toEqual([0, 200, 400, 600]);
  });
  it("tous les sièges, un seul siège, banc oblique", () => {
    expect(benchPositions([0, 0], [30, 40], 4, 1)).toHaveLength(4);
    expect(benchPositions([5, 5], [50, 50], 1, 2)).toEqual([[5, 5]]);
    const d = benchPositions([0, 0], [30, 40], 3, 1);
    expect(d[1]).toEqual([15, 20]);
  });
  it("paramètres invalides", () => {
    expect(() => benchPositions([0, 0], [1, 1], 0, 1)).toThrow(/sièges/);
    expect(() => benchPositions([0, 0], [1, 1], 4, 0)).toThrow(/pas/);
    expect(() => benchPositions([0, 0], [1, 1], 2.5, 1)).toThrow();
  });
  it("addBench : places manuelles à la suite, modèle mémorisé, salle valide", () => {
    const r = addBench(grid(), [100, 100], [500, 100], 5, 2);
    expect(r.ids).toEqual(["p7", "p8", "p9"]);
    expect(r.room.points.slice(-3).map((p) => [p.label, p.source])).toEqual([[7, "manual"], [8, "manual"], [9, "manual"]]);
    expect(r.room.seatModel).toEqual({ kind: "bench", stride: 2 });
    expect(validateRoom(r.room)).toEqual([]);
    expect(addBench(grid(1, 1, "validated"), [1, 1], [9, 1], 3, 1).room.status).toBe("review");
  });
  it("addBench deux fois : ids distincts", () => {
    const a = addBench(grid(1, 1), [0, 0], [10, 0], 3, 1).room;
    const b = addBench(a, [0, 50], [10, 50], 3, 1).room;
    expect(new Set(b.points.map((p) => p.id)).size).toBe(b.points.length);
    expect(validateRoom(b)).toEqual([]);
  });
});

describe("cercle et rangées courbes", () => {
  const onCircle = (cx: number, cy: number, r: number, degs: number[]): [number, number][] =>
    degs.map((d) => [cx + r * Math.cos((d * Math.PI) / 180), cy + r * Math.sin((d * Math.PI) / 180)]);
  it("retrouve le centre et le rayon", () => {
    const f = fitCircle(onCircle(500, 600, 300, [-130, -110, -90, -70, -50]))!;
    expect(f.center[0]).toBeCloseTo(500, 6);
    expect(f.center[1]).toBeCloseTo(600, 6);
    expect(f.radius).toBeCloseTo(300, 6);
  });
  it("tolère un peu de bruit", () => {
    const pts = onCircle(500, 600, 300, [-130, -110, -90, -70, -50]).map(([x, y], i): [number, number] => [x + (i % 2 ? 2 : -2), y + (i % 3 ? 1 : -1)]);
    const f = fitCircle(pts)!;
    expect(Math.hypot(f.center[0] - 500, f.center[1] - 600)).toBeLessThan(15);
  });
  it("points alignés ou trop peu : null", () => {
    expect(fitCircle([[0, 0], [10, 10], [20, 20], [30, 30]])).toBeNull();
    expect(fitCircle([[0, 0], [1, 1]])).toBeNull();
  });
  const arcs = (): Room => {
    const r = newRoom("T", "T.jpg", 1000, 1000);
    const pts = [
      ...onCircle(500, 900, 200, [-120, -90, -60]).map((p, i) => ({ id: `i${i}`, p })),
      ...onCircle(500, 900, 320, [-120, -90, -60]).map((p, i) => ({ id: `o${i}`, p })),
    ];
    r.points = pts.map(({ id, p }, k) => ({ id, x: p[0], y: p[1], label: k + 1, source: "manual" as const }));
    return r;
  };
  it("setRadial puis renumérotation : rangée intérieure de gauche à droite, extérieure en sens inverse", () => {
    const r = renumber(setNumbering(setRadial(arcs(), [500, 900], "inner"), { direction: "asc" }));
    expect(labels(r)).toEqual({ i0: 1, i1: 2, i2: 3, o2: 4, o1: 5, o0: 6 });
    expect(validateRoom(r)).toEqual([]);
    expect(r.numbering).toMatchObject({ rows: "radial", start: "inner" });
  });
  it("départ par l'extérieur, sens inverse", () => {
    const r = renumber(setNumbering(setRadial(arcs(), [500, 900], "outer"), { direction: "desc" }));
    expect(labels(r)).toEqual({ o2: 1, o1: 2, o0: 3, i0: 4, i1: 5, i2: 6 });
  });
  it("une rangée courbe continue à travers une allée (trou dans l'arc)", () => {
    const r = arcs();
    r.points = [...r.points, ...onCircle(500, 900, 200, [-40, -30]).map((p, i) => ({ id: `a${i}`, x: p[0], y: p[1], label: 7 + i, source: "manual" as const }))];
    const out = renumber(setNumbering(setRadial(r, [500, 900], "inner"), { direction: "asc" }));
    expect([out.points.find((p) => p.id === "a0")!.label, out.points.find((p) => p.id === "a1")!.label]).toEqual([4, 5]);
  });
  it("ligne de départ en rangées courbes : rangée visée et sens de rotation", () => {
    const r = setRadial(arcs(), [500, 900], "inner");
    // flèche sur la rangée intérieure, de gauche (−120°) à droite (−60°) : sens croissant
    expect(startFromLine(r, [400, 727], [600, 727])).toMatchObject({ rows: "radial", start: "inner", direction: "asc" });
    // flèche sur la rangée extérieure, de droite à gauche
    expect(startFromLine(r, [660, 622], [340, 622])).toMatchObject({ rows: "radial", start: "outer", direction: "desc" });
  });
  it("setStraight revient à des rangées droites valides", () => {
    const r = setStraight(setRadial(arcs(), [500, 900], "outer"));
    expect(r.numbering).toMatchObject({ rows: "straight", center: null, start: "right", axis: "columns" });
    expect(validateRoom(r)).toEqual([]);
  });
});
