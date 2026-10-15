"""Amphis à rangées courbes ou obliques : détection par modèle tourné, puis numérotation par arcs.

Usage : python prototype/seat_arcs.py <salle> --seed X,Y --size W,H --center CX,CY [--thr 0.6] [--step 6]
`--seed` = centre d'une table de référence (avec ses chaises), `--center` = centre des arcs (pixels de l'image).
Écrit prototype/check/<salle>_arcs.jpg et prototype/coords/<salle>.csv.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import maximum_filter

from seat_match import ncc

HERE = Path(__file__).parent
SCALE = 2  # on cherche sur l'image réduite de moitié (plus rapide), les positions sont ramenées en pleine taille


def find_rotated(gray_img: Image.Image, seed, size, thr, step, angles) -> list[tuple[float, float, float, float]]:
    """[(x, y, score, angle)] en pixels de l'image d'origine, un seul candidat par table (suppression des non-maxima)."""
    small = gray_img.resize((gray_img.width // SCALE, gray_img.height // SCALE), Image.LANCZOS)
    g = np.asarray(small, dtype=np.float64)
    w, h = size[0] // SCALE, size[1] // SCALE
    sx, sy = seed[0] // SCALE, seed[1] // SCALE
    side = int(np.hypot(w, h)) + 4
    base = small.crop((sx - side // 2, sy - side // 2, sx - side // 2 + side, sy - side // 2 + side))
    cands = []
    for ang in angles:
        t = np.asarray(base.rotate(ang, resample=Image.BICUBIC, fillcolor=255), dtype=np.float64)
        o = (side - w) // 2, (side - h) // 2
        tpl = t[o[1]:o[1] + h, o[0]:o[0] + w]
        score = ncc(g, tpl)
        nms = maximum_filter(score, size=(max(h, 3) // 2 + 1, max(w, 3) // 2 + 1))
        ys, xs = np.nonzero((score >= thr) & (score == nms))
        cands += [(float(x * SCALE), float(y * SCALE), float(score[y, x]), float(ang)) for x, y in zip(xs, ys)]
    cands.sort(key=lambda c: -c[2])
    kept: list[tuple[float, float, float, float]] = []
    min_d = 0.55 * min(size)
    for c in cands:
        if all(np.hypot(c[0] - k[0], c[1] - k[1]) >= min_d for k in kept):
            kept.append(c)
    return kept


def refine_center(pts: list[tuple[float, float]], guess, span: float = 400, step: float = 10, bin_: float = 12):
    """Centre qui rend les rayons les plus groupés (histogramme le plus piqué) : les tables d'un même arc ont le même rayon."""
    arr = np.asarray(pts)
    best = None
    for cx in np.arange(guess[0] - span, guess[0] + span + 1, step):
        for cy in np.arange(guess[1] - span, guess[1] + span + 1, step):
            r = np.hypot(arr[:, 0] - cx, arr[:, 1] - cy)
            h, _ = np.histogram(r, bins=np.arange(0, r.max() + bin_, bin_))
            sc = float((h.astype(float) ** 2).sum())
            if best is None or sc > best[0]:
                best = (sc, cx, cy)
    return best[1], best[2]


def number_arcs(pts: list[tuple[float, float]], center, tol: float) -> list[list[tuple[float, float]]]:
    """Regroupe par rayon (arcs), de l'intérieur vers l'extérieur ; chaque arc trié par angle."""
    cx, cy = center
    rad = [(float(np.hypot(x - cx, y - cy)), x, y) for x, y in pts]
    rad.sort()
    arcs: list[list[tuple[float, float, float]]] = []
    for r, x, y in rad:
        if arcs and r - np.mean([a[0] for a in arcs[-1]]) <= tol:
            arcs[-1].append((r, x, y))
        else:
            arcs.append([(r, x, y)])
    out = []
    for arc in arcs:
        out.append([(x, y) for _, x, y in sorted(arc, key=lambda a: np.arctan2(a[2] - cy, a[1] - cx))])
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("room")
    ap.add_argument("--seed", required=True)
    ap.add_argument("--size", required=True)
    ap.add_argument("--center", required=True)
    ap.add_argument("--thr", type=float, default=0.6)
    ap.add_argument("--step", type=int, default=6)
    ap.add_argument("--amin", type=int, default=-120)
    ap.add_argument("--amax", type=int, default=120)
    ap.add_argument("--refine", action="store_true", help="ajuster le centre sur les tables détectées")
    ap.add_argument("--tol", type=float, default=40, help="écart de rayon toléré dans un même arc (px)")
    a = ap.parse_args()
    seed = tuple(int(v) for v in a.seed.split(","))
    size = tuple(int(v) for v in a.size.split(","))
    center = tuple(float(v) for v in a.center.split(","))
    im = Image.open(HERE / "map" / f"{a.room}.jpg").convert("RGB")
    found = find_rotated(im.convert("L"), seed, size, a.thr, a.step, range(a.amin, a.amax + 1, a.step))
    print(f"{a.room}: {len(found)} tables")
    if a.refine:
        center = refine_center([(f[0], f[1]) for f in found], center)
        print(f"centre ajusté : {center[0]:.0f},{center[1]:.0f}")
    arcs = number_arcs([(f[0], f[1]) for f in found], center, a.tol)
    pts, n = [], 0
    for i, arc in enumerate(arcs):
        for x, y in (arc if i % 2 == 0 else arc[::-1]):
            n += 1
            pts.append((x, y, n))
    print(f"{len(arcs)} arcs : {[len(x) for x in arcs]}")
    d = ImageDraw.Draw(im)
    d.ellipse([center[0] - 15, center[1] - 15, center[0] + 15, center[1] + 15], fill="blue")
    for x, y, n in pts:
        d.ellipse([x - 20, y - 20, x + 20, y + 20], outline="red", width=4)
        d.text((x - 10, y - 6), str(n), fill="red", font_size=22)
    (HERE / "check").mkdir(exist_ok=True)
    im.save(HERE / "check" / f"{a.room}_arcs.jpg", quality=85)
    (HERE / "coords" / f"{a.room}.csv").write_text(
        "x,y,label\n" + "".join(f"{round(x)},{round(y)},{n}\n" for x, y, n in pts))


if __name__ == "__main__":
    main()
