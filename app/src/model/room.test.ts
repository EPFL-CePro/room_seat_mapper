import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkRoom, jsRound, newRoom, RoomFileError, roomToCsv, validateRoom, type Room } from "./room";

const vectors = JSON.parse(readFileSync(new URL("../../../tests/vectors/csv.json", import.meta.url), "utf-8"));

function roomWith(points: { x: number; y: number; label: number }[]): Room {
  const r = newRoom("AAC_014", "AAC_014.jpg", 1000, 1000);
  r.points = points.map((p, i) => ({ id: `p${i}`, source: "auto", ...p }));
  return r;
}

describe("export CSV (vecteurs partagés)", () => {
  for (const c of vectors.cases as { name: string; points: never[]; csv?: string; error?: boolean }[])
    it(c.name, () => {
      if (c.error) expect(() => roomToCsv(roomWith(c.points))).toThrow(RoomFileError);
      else expect(roomToCsv(roomWith(c.points))).toBe(c.csv);
    });
  it("arrondi demi vers le haut", () => expect([0.5, 1.5, 2.5, 3.4999, -0.5].map(jsRound)).toEqual([1, 2, 3, 3, 0]));
});

describe("validation", () => {
  it("une salle neuve est valide", () => expect(validateRoom(newRoom("X", "X.jpg", 10, 10))).toEqual([]));
  it("signale tous les problèmes", () => {
    const r = roomWith([{ x: -1, y: 5, label: 1 }, { x: 5, y: 5000, label: 1 }]);
    (r as { status: string }).status = "bogus";
    r.seatModel.stride = 0;
    expect(validateRoom(r)).toHaveLength(5); // status, stride, x hors image, y hors image, label en double
  });
  it("rangées courbes valides", () => {
    const r = newRoom("X", "X.jpg", 1000, 1000);
    Object.assign(r.numbering, { rows: "radial", start: "inner", center: [500, 100] });
    expect(validateRoom(r)).toEqual([]);
  });
  it("anciens statuts : validated → done, les autres → todo", () => {
    const status = (v: string) => checkRoom({ ...newRoom("X", "X.jpg", 10, 10), status: v }).status;
    expect(["validated", "auto", "review", "manual", "skipped", "todo", "done"].map(status))
      .toEqual(["done", "todo", "todo", "todo", "todo", "todo", "done"]);
  });
  it("un ancien roomArea est toléré", () => {
    expect(validateRoom({ ...newRoom("X", "X.jpg", 10, 10), roomArea: [[0, 0], [1, 1], [2, 2]] })).toEqual([]);
  });
  it("racine non objet", () => expect(validateRoom([])).toEqual(["la racine doit être un objet"]));

  const base = () => newRoom("X", "X.jpg", 1000, 1000);
  const pt = (o: object) => ({ id: "a", x: 1, y: 1, label: 1, source: "auto", ...o });
  const mutations: [string, (r: any) => void][] = [
    ["version", (r) => (r.version = 2)],
    ["id vide", (r) => (r.id = "")],
    ["largeur nulle", (r) => (r.image.width = 0)],
    ["center manquant", (r) => (r.numbering.rows = "radial")],
    ["inner avec rangées droites", (r) => (r.numbering.start = "inner")],
    ["zone invalide", (r) => (r.zones = [{ kind: "x", polygon: [] }])],
    ["x booléen", (r) => r.points.push(pt({ x: true }))],
    ["label non entier", (r) => r.points.push(pt({ label: 1.5 }))],
    ["source inconnue", (r) => r.points.push(pt({ source: "robot" }))],
    ["id en double", (r) => r.points.push(pt({}), pt({ x: 2, y: 2, label: 2 }))],
  ];
  for (const [name, mutate] of mutations)
    it(`refuse : ${name}`, () => {
      const r = base();
      mutate(r);
      expect(validateRoom(r).length).toBeGreaterThan(0);
      expect(() => checkRoom(r)).toThrow(RoomFileError);
    });
});
