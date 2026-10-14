import { describe, expect, it } from "vitest";
import { distToSegment, nearestEdge, nearestPoint, nearestVertex, normRect, pointInPolygon, pointsInRect } from "./hit";

const view = { scale: 0.5, tx: 10, ty: 20 }; // écran = image × 0,5 + (10, 20)
const pts = [{ id: "a", x: 100, y: 100 }, { id: "b", x: 104, y: 100 }, { id: "c", x: 400, y: 400 }];

describe("hit-testing", () => {
  it("point le plus proche dans le rayon", () => {
    // a est à l'écran (60, 70), b à (62, 70)
    expect(nearestPoint(view, pts, 61.5, 70, 10)?.id).toBe("b");
    expect(nearestPoint(view, pts, 60, 71, 10)?.id).toBe("a");
    expect(nearestPoint(view, pts, 300, 300, 10)).toBeNull();
  });
  it("rayon en pixels écran, indépendant du zoom", () => {
    const far = { scale: 4, tx: 0, ty: 0 };
    expect(nearestPoint(far, pts, 100 * 4 + 5, 100 * 4, 8)?.id).toBe("a");
    expect(nearestPoint(far, pts, 100 * 4 + 60, 100 * 4, 8)).toBeNull();
  });
  it("rectangle de sélection (normalisé)", () => {
    const r = normRect(80, 90, 40, 50);
    expect(r).toEqual({ x0: 40, y0: 50, x1: 80, y1: 90 });
    expect(pointsInRect(view, pts, r).sort()).toEqual(["a", "b"]);
  });
  it("point dans un polygone", () => {
    const sq = [[0, 0], [10, 0], [10, 10], [0, 10]] as const;
    expect(pointInPolygon(5, 5, sq)).toBe(true);
    expect(pointInPolygon(15, 5, sq)).toBe(false);
    expect(pointInPolygon(-1, 5, sq)).toBe(false);
    const l = [[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]] as const; // en L
    expect(pointInPolygon(2, 8, l)).toBe(false);
    expect(pointInPolygon(8, 8, l)).toBe(true);
  });
  it("distance à un segment", () => {
    expect(distToSegment(5, 3, [0, 0], [10, 0])).toEqual({ dist: 3, t: 0.5 });
    expect(distToSegment(-4, 3, [0, 0], [10, 0]).dist).toBe(5);
    expect(distToSegment(1, 1, [2, 2], [2, 2]).dist).toBeCloseTo(Math.SQRT2);
  });
  it("sommet et arête les plus proches", () => {
    const poly = [[0, 0], [100, 0], [100, 100], [0, 100]] as const;
    const v = { scale: 1, tx: 0, ty: 0 };
    expect(nearestVertex(v, poly, 98, 3, 10)).toBe(1);
    expect(nearestVertex(v, poly, 50, 50, 10)).toBe(-1);
    const e = nearestEdge(v, poly, 40, 4, 10);
    expect(e?.index).toBe(0);
    expect(e?.at[0]).toBeCloseTo(40);
    expect(e?.at[1]).toBeCloseTo(0);
    expect(nearestEdge(v, poly, 50, 50, 10)).toBeNull();
  });
});
