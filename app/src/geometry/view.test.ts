import { describe, expect, it } from "vitest";
import { fitView, imageToScreen, panBy, scaleLimits, screenToImage, zoomAt } from "./view";

describe("vue", () => {
  const lim = scaleLimits(2000, 1000, 800, 600);

  it("ajuste l'image entière dans la zone, centrée", () => {
    const v = fitView(2000, 1000, 800, 600, 0);
    expect(v.scale).toBeCloseTo(0.4);
    expect(v.tx).toBeCloseTo(0);
    expect(v.ty).toBeCloseTo(100);
  });

  it("ne produit jamais une échelle nulle ou négative", () => {
    expect(fitView(1000, 1000, 10, 10, 16).scale).toBeGreaterThan(0);
  });

  it("écran ↔ image sont inverses", () => {
    const v = { scale: 0.37, tx: 12, ty: -40 };
    const [x, y] = screenToImage(v, 250, 180);
    const [sx, sy] = imageToScreen(v, x, y);
    expect(sx).toBeCloseTo(250);
    expect(sy).toBeCloseTo(180);
  });

  it("le zoom garde fixe le point image sous le curseur", () => {
    const v = fitView(2000, 1000, 800, 600);
    const before = screenToImage(v, 300, 250);
    const z = zoomAt(v, 300, 250, 3, lim);
    expect(z.scale).toBeCloseTo(v.scale * 3);
    const after = screenToImage(z, 300, 250);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });

  it("l'échelle est bornée", () => {
    const v = fitView(2000, 1000, 800, 600);
    expect(zoomAt(v, 0, 0, 1e6, lim).scale).toBe(lim.max);
    expect(zoomAt(v, 0, 0, 1e-6, lim).scale).toBe(lim.min);
  });

  it("déplacement", () => {
    expect(panBy({ scale: 1, tx: 5, ty: 6 }, 10, -2)).toEqual({ scale: 1, tx: 15, ty: 4 });
  });
});
