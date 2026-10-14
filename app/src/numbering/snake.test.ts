import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultTol, snake, strideSelect, type SeatPoint, type SnakeOptions } from "./snake";

const root = new URL("../../../tests/", import.meta.url);
const vectors = JSON.parse(readFileSync(new URL("vectors/numbering.json", root), "utf-8"));

interface Case {
  name: string;
  params: SnakeOptions;
  points: SeatPoint[];
  expected: Record<string, number>;
}

function shuffled<T>(a: T[]): T[] {
  const r = [...a];
  let s = 12345; // LCG déterministe
  for (let i = r.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    const j = s % (i + 1);
    [r[i], r[j]] = [r[j]!, r[i]!];
  }
  return r;
}

describe("vecteurs partagés", () => {
  for (const c of vectors.cases as Case[]) {
    it(c.name, () => expect(snake(c.points, c.params)).toEqual(c.expected));
    it(`${c.name} (ordre d'entrée mélangé)`, () => expect(snake(shuffled(c.points), c.params)).toEqual(c.expected));
  }
  for (const c of vectors.stride as { places: number; stride: number; kept: number[] }[])
    it(`${c.places} places, une sur ${c.stride}`, () =>
      expect(strideSelect(Array.from({ length: c.places }, (_, i) => i), c.stride)).toEqual(c.kept));
});

describe("cas limites", () => {
  it("aucun point", () => expect(snake([], { start: "right", tol: 5 })).toEqual({}));
  it("stride invalide", () => {
    for (const bad of [0, -1, 1.5]) expect(() => strideSelect([1, 2, 3], bad)).toThrow();
  });
  it("paramètres invalides", () => {
    const p = [{ id: "a", x: 1, y: 1 }];
    expect(() => snake(p, { start: "inner", tol: 5 })).toThrow();
    expect(() => snake(p, { start: "right", tol: 5, rows: "radial", center: [0, 0] })).toThrow();
    expect(() => snake(p, { start: "inner", tol: 5, rows: "radial" })).toThrow();
    expect(() => snake(p, { start: "right", tol: 5, direction: "up" as never })).toThrow();
    expect(() => snake(p, { start: "right", tol: 5, rows: "spiral" as never })).toThrow();
  });
  it("ids en double", () =>
    expect(() => snake([{ id: "a", x: 1, y: 1 }, { id: "a", x: 2, y: 2 }], { start: "right", tol: 5 })).toThrow());
  it("tolérance par défaut", () => expect(defaultTol(60)).toBeCloseTo(21));
});

describe("salles de référence de room_plans", () => {
  function reference(name: string) {
    const lines = readFileSync(new URL(`data/${name}.csv`, root), "utf-8").trim().split("\n").slice(1);
    const rows = lines.map((l) => l.split(",").map(Number) as [number, number, number]);
    return {
      points: rows.map(([x, y, label]) => ({ id: `p${label}`, x, y })),
      expected: Object.fromEntries(rows.map(([, , label]) => [`p${label}`, label])),
    };
  }
  it("AAC_014 : tables en colonnes", () => {
    const { points, expected } = reference("AAC_014");
    expect(snake(shuffled(points), { start: "right", direction: "asc", tol: 25 })).toEqual(expected);
  });
  it("CE_1_1 : rangées qui traversent les allées", () => {
    const { points, expected } = reference("CE_1_1");
    expect(points).toHaveLength(110);
    expect(snake(shuffled(points), { start: "bottom", direction: "desc", tol: 35 })).toEqual(expected);
  });
});
