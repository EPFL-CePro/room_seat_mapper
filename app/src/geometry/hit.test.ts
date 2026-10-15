import { describe, expect, it } from "vitest";
import { nearestPoint, normRect, pointsInRect } from "./hit";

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
});
