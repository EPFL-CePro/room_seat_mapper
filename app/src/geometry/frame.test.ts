import { describe, expect, it } from "vitest";
import { corners, cursorFor, frameOf, fromLocal, hitHandle, moveBy, rotateBy, scaleBy, toLocal, type Frame } from "./frame";

const id = (x: number, y: number): [number, number] => [x, y]; // écran = image
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe("cadre de transformation", () => {
  const f: Frame = { cx: 100, cy: 50, w: 200, h: 100, angle: 0 }; // x 0..200, y 0..100

  it("frameOf : englobant + marge ; repère local aller-retour (cadre tourné)", () => {
    expect(frameOf([{ x: 0, y: 0 }, { x: 200, y: 100 }], 10)).toEqual({ cx: 100, cy: 50, w: 220, h: 120, angle: 0 });
    const g = { ...f, angle: 0.7 };
    close(fromLocal(g, ...toLocal(g, 37, -12)), [37, -12]);
  });

  it("coin : le coin opposé reste fixe", () => {
    const { map, frame, sx, sy } = scaleBy(f, "se", 300, 150); // coin bas-droit tiré de (200,100) à (300,150)
    expect([sx, sy]).toEqual([1.5, 1.5]);
    close(map(0, 0), [0, 0]);                 // coin nw : fixe
    close(map(200, 100), [300, 150]);
    close(map(100, 50), [150, 75]);
    expect(frame).toEqual({ cx: 150, cy: 75, w: 300, h: 150, angle: 0 });
  });

  it("côté : une seule dimension ; Maj = proportions ; Alt = depuis le centre ; échelle négative = retournement", () => {
    const e = scaleBy(f, "e", 100, 999);     // côté droit ramené au milieu : x × 0,5, y inchangé
    expect([e.sx, e.sy]).toEqual([0.5, 1]);
    close(e.map(200, 100), [100, 100]);
    const u = scaleBy(f, "se", 300, 110, { uniform: true });
    expect([u.sx, u.sy]).toEqual([1.5, 1.5]);
    const c = scaleBy(f, "e", 250, 50, { fromCenter: true });
    expect(c.sx).toBe(1.5);
    close(c.map(100, 50), [100, 50]);         // centre fixe
    close(c.map(200, 50), [250, 50]);
    const flip = scaleBy(f, "e", -200, 50);   // au-delà du côté opposé
    expect(flip.sx).toBe(-1);
    close(flip.map(200, 50), [-200, 50]);
    expect(flip.frame.w).toBe(200);
  });

  it("cadre tourné de 90° : l'échelle suit ses axes", () => {
    const g: Frame = { cx: 0, cy: 0, w: 100, h: 20, angle: Math.PI / 2 }; // à l'écran : 20 de large, 100 de haut
    const { map, sx } = scaleBy(g, "e", 0, 100);                         // poignée « e » est en bas à l'écran (0, 50)
    expect(sx).toBeCloseTo(1.5, 6);
    close(map(0, 50), [0, 100]);
    close(map(0, -50), [0, -50]);
  });

  it("rotation autour du centre ; Maj = pas de 15° ; le cadre tourne aussi", () => {
    const r = rotateBy(f, [200, 50], [100, 150]);   // de « à droite » à « en dessous » : +90°
    expect(r.deg).toBeCloseTo(90, 6);
    close(r.map(200, 50), [100, 150]);
    expect(r.frame.angle).toBeCloseTo(Math.PI / 2, 6);
    const s = rotateBy(f, [200, 50], [200, 70], 15); // ≈ 11,3° → 15°
    expect(s.deg).toBeCloseTo(15, 6);
    let x = 200, y = 50;
    let g = f;
    for (let i = 0; i < 4; i++) { const q = rotateBy(g, [g.cx + 10, g.cy], [g.cx, g.cy + 10]); [x, y] = q.map(x, y); g = q.frame; }
    close([x, y], [200, 50]);
  });

  it("déplacement", () => {
    const m = moveBy(f, 5, -3);
    close(m.map(1, 1), [6, -2]);
    expect([m.frame.cx, m.frame.cy]).toEqual([105, 47]);
  });

  it("poignées sous le pointeur, dedans, dehors ; curseurs", () => {
    expect(hitHandle(f, 0, 0, id)).toBe("nw");
    expect(hitHandle(f, 200, 50, id)).toBe("e");
    expect(hitHandle(f, 100, -26, id)).toBe("rotate"); // au-dessus du milieu du haut
    expect(hitHandle(f, 60, 60, id)).toBe("inside");
    expect(hitHandle(f, 400, 400, id)).toBeNull();
    expect(cursorFor(f, "e", id)).toBe("ew-resize");
    expect(cursorFor(f, "n", id)).toBe("ns-resize");
    expect(cursorFor({ ...f, w: 100 }, "se", id)).toBe("nwse-resize");
    expect(cursorFor({ ...f, angle: Math.PI / 2 }, "e", id)).toBe("ns-resize");
    expect(corners(f)).toEqual([[0, 0], [200, 0], [200, 100], [0, 100]]);
  });
});
