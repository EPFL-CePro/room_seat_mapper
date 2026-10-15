"""Détection de sièges d'amphi par modèle (corrélation normalisée).

Usage : python prototype/seat_match.py <salle> --seed X,Y [--size W,H] [--thr 0.7]
`--seed` = centre d'un siège de référence (pixels de l'image), `--size` = taille de la fenêtre modèle.
Écrit prototype/check/<salle>_seats.jpg (tous les sièges trouvés) ; ne touche ni map/ ni coords/.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import maximum_filter, uniform_filter
from scipy.signal import fftconvolve

HERE = Path(__file__).parent


def ncc(img: np.ndarray, tpl: np.ndarray) -> np.ndarray:
    """Corrélation croisée normalisée (valeurs dans [-1, 1]), même taille que `img`, centrée sur le modèle."""
    th, tw = tpl.shape
    t = tpl - tpl.mean()
    tn = np.sqrt((t ** 2).sum())
    num = fftconvolve(img, t[::-1, ::-1], mode="same")
    n = th * tw
    mean = uniform_filter(img, size=(th, tw), mode="constant") * 1.0
    sq = uniform_filter(img ** 2, size=(th, tw), mode="constant")
    var = np.maximum(sq - mean ** 2, 0) * n
    den = np.sqrt(var) * tn
    out = np.zeros_like(num)
    ok = den > 1e-6
    out[ok] = num[ok] / den[ok]
    return out


def find_seats(gray: np.ndarray, seed: tuple[int, int], size: tuple[int, int], thr: float) -> list[tuple[int, int, float]]:
    w, h = size
    x, y = seed
    tpl = gray[y - h // 2:y - h // 2 + h, x - w // 2:x - w // 2 + w]
    score = ncc(gray, tpl)
    nms = maximum_filter(score, size=(int(h * 0.8), int(w * 0.8)))
    ys, xs = np.nonzero((score >= thr) & (score == nms))
    return sorted((int(a), int(b), float(score[b, a])) for a, b in zip(xs, ys))


def group_rows(seats: list[tuple[int, int, float]], tol: float) -> list[list[tuple[int, int]]]:
    """Rangées horizontales (y proches), chacune triée de gauche à droite."""
    rows: list[list[tuple[int, int]]] = []
    for x, y, _ in sorted(seats, key=lambda s: s[1]):
        if rows and abs(y - np.mean([p[1] for p in rows[-1]])) <= tol:
            rows[-1].append((x, y))
        else:
            rows.append([(x, y)])
    return [sorted(r) for r in rows]


def split_blocks(row: list[tuple[int, int]], gap: float) -> list[list[tuple[int, int]]]:
    blocks = [[row[0]]]
    for p in row[1:]:
        if p[0] - blocks[-1][-1][0] > gap:
            blocks.append([])
        blocks[-1].append(p)
    return blocks


def pick(rows, seat_stride: int, row_stride: int, gap: float) -> list[list[tuple[int, int]]]:
    """Garde 1 banc sur `row_stride` et, dans chaque bloc de la rangée, 1 siège sur `seat_stride` (en partant du 1er)."""
    out = []
    for r in rows[::row_stride]:
        out.append([p for b in split_blocks(r, gap) for p in b[::seat_stride]])
    return out


def snake(rows: list[list[tuple[int, int]]]) -> list[tuple[int, int, int]]:
    """Rangée du haut d'abord, gauche→droite, puis alternance."""
    pts, n = [], 0
    for i, r in enumerate(rows):
        for x, y in (r if i % 2 == 0 else r[::-1]):
            n += 1
            pts.append((x, y, n))
    return pts


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("room")
    ap.add_argument("--seed", required=True)
    ap.add_argument("--size", default="60,36")
    ap.add_argument("--thr", type=float, default=0.7)
    ap.add_argument("--seat-stride", type=int, default=2)
    ap.add_argument("--row-stride", type=int, default=2)
    ap.add_argument("--fill-first", action="store_true", help="rangée 1 incomplète : reprendre les colonnes de la suivante")
    a = ap.parse_args()
    seed = tuple(int(v) for v in a.seed.split(","))
    size = tuple(int(v) for v in a.size.split(","))
    im = Image.open(HERE / "map" / f"{a.room}.jpg").convert("RGB")
    gray = np.asarray(im.convert("L"), dtype=np.float64)
    seats = find_seats(gray, seed, size, a.thr)
    rows = group_rows(seats, tol=size[1] * 0.6)
    chosen = pick(rows, a.seat_stride, a.row_stride, gap=size[0] * 1.5)
    if a.fill_first and len(chosen) > 1 and len(chosen[0]) < len(chosen[1]):
        y0 = int(np.mean([p[1] for p in chosen[0]]))
        chosen[0] = [(x, y0) for x, _ in chosen[1]]
    pts = snake(chosen)
    print(f"{a.room}: {len(seats)} sièges, {len(rows)} bancs -> {len(chosen)} rangées, {len(pts)} places "
          f"({[len(r) for r in chosen]})")
    d = ImageDraw.Draw(im)
    for x, y, _ in seats:
        d.ellipse([x - 5, y - 5, x + 5, y + 5], outline="gray", width=2)
    for x, y, n in pts:
        d.ellipse([x - 22, y - 22, x + 22, y + 22], outline="red", width=4)
        d.text((x - 10, y - 6), str(n), fill="red", font_size=22)
    (HERE / "check").mkdir(exist_ok=True)
    im.save(HERE / "check" / f"{a.room}_seats.jpg", quality=85)
    out = HERE / "coords" / f"{a.room}.csv"
    out.write_text("x,y,label\n" + "".join(f"{x},{y},{n}\n" for x, y, n in pts))


if __name__ == "__main__":
    main()
