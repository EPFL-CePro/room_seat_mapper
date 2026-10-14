"""Complétion de grille : retrouve les tables que la détection par zones blanches a ratées.

Une table dont la zone blanche est coupée par un trait (axe de cote, cloison…) ou fusionnée avec un mur n'est pas
retenue. On reconstruit le réseau (colonnes × rangées) des tables détectées, on propose les nœuds qui manquent et on ne
garde que ceux où un **contour de table est réellement dessiné** (quatre côtés sombres, intérieur surtout blanc).
Fonctions pures.
"""
from __future__ import annotations

import numpy as np

DARK = 140       # gris en dessous duquel un pixel est « du trait »
WHITE = 170
EDGE_BAND = 3    # demi-épaisseur de la bande testée sur chaque côté (px)
EDGE_MIN = 0.85  # part minimale du côté couverte par du trait
INTERIOR_MIN = 0.5
SEARCH = 3       # recherche du meilleur calage à ± SEARCH px


def cluster_1d(vals: np.ndarray, tol: float) -> list[list[int]]:
    idx = np.argsort(vals)
    groups: list[list[int]] = []
    last = None
    for i in idx:
        if last is None or vals[i] - last > tol:
            groups.append([])
        groups[-1].append(int(i))
        last = vals[i]
    return groups


def outline_score(gray: np.ndarray, cx: float, cy: float, w: float, h: float) -> tuple[float, float]:
    """(plus faible des quatre côtés couverts par du trait, part de blanc de l'intérieur) pour un rectangle centré en (cx, cy)."""
    H, W = gray.shape
    x0, x1 = int(round(cx - w / 2)), int(round(cx + w / 2))
    y0, y1 = int(round(cy - h / 2)), int(round(cy + h / 2))
    t = EDGE_BAND
    if x0 - t < 0 or y0 - t < 0 or x1 + t >= W or y1 + t >= H or x1 - x0 < 20 or y1 - y0 < 20:
        return 0.0, 0.0
    dark = gray < DARK
    top = dark[y0 - t:y0 + t + 1, x0:x1 + 1].any(axis=0).mean()
    bottom = dark[y1 - t:y1 + t + 1, x0:x1 + 1].any(axis=0).mean()
    left = dark[y0:y1 + 1, x0 - t:x0 + t + 1].any(axis=1).mean()
    right = dark[y0:y1 + 1, x1 - t:x1 + t + 1].any(axis=1).mean()
    m = 8
    inner = gray[y0 + m:y1 - m + 1, x0 + m:x1 - m + 1]
    white = float((inner > WHITE).mean()) if inner.size else 0.0
    return float(min(top, bottom, left, right)), white


def best_fit(gray: np.ndarray, cx: float, cy: float, w: float, h: float) -> tuple[float, float, float] | None:
    """Meilleur calage (cx, cy, score) à ± SEARCH px si le contour est assez net, sinon None."""
    best = None
    for dy in range(-SEARCH, SEARCH + 1):
        for dx in range(-SEARCH, SEARCH + 1):
            edge, white = outline_score(gray, cx + dx, cy + dy, w, h)
            if edge >= EDGE_MIN and white >= INTERIOR_MIN and (best is None or edge > best[2]):
                best = (cx + dx, cy + dy, edge)
    return best


def _lattice(centers: np.ndarray, sizes: float, tol: float) -> tuple[list[float], float]:
    """Positions des lignes (colonnes ou rangées) + pas élémentaire ; comble les écarts de k pas (k ≥ 2)."""
    groups = cluster_1d(centers, tol)
    pos = sorted(float(np.mean(centers[g])) for g in groups if len(g) >= 2)
    if len(pos) < 2:
        return pos, 0.0
    diffs = np.diff(pos)
    unit = float(np.median(diffs[diffs <= 1.3 * diffs.min()]))
    if unit < 0.8 * sizes:        # lignes plus serrées que la table : réseau non fiable
        return pos, 0.0
    out = [pos[0]]
    for a, b in zip(pos, pos[1:]):
        k = round((b - a) / unit)
        if k >= 2 and abs((b - a) / unit - k) < 0.12:
            out += [a + (b - a) * j / k for j in range(1, k)]
        out.append(b)
    return out, unit


def complete_grid(gray: np.ndarray, desks: list, L: float, S: float) -> list:
    """Renvoie les tables manquantes (même type que `desks`, vérifiées par leur contour) ; la liste d'entrée n'est pas modifiée."""
    if len(desks) < 6:
        return []
    horizontal = np.median([d.w for d in desks]) >= np.median([d.h for d in desks])
    w, h = (L, S) if horizontal else (S, L)
    cx = np.array([d.cx for d in desks])
    cy = np.array([d.cy for d in desks])
    tol = 0.35 * S
    cols, ux = _lattice(cx, w, tol)
    rows, uy = _lattice(cy, h, tol)
    if ux == 0 or uy == 0:
        return []
    ext_cols = [cols[0] - ux, cols[-1] + ux]
    ext_rows = [rows[0] - uy, rows[-1] + uy]
    new = []

    def free(x, y):
        return not np.any((np.abs(cx - x) < 0.5 * w) & (np.abs(cy - y) < 0.5 * h))

    def probe(xs, ys, keep_min=1):
        found = []
        for x in xs:
            for y in ys:
                if free(x, y):
                    fit = best_fit(gray, x, y, w, h)
                    if fit:
                        found.append((fit[0], fit[1]))
        return found if len(found) >= keep_min else []

    tpl = desks[0]
    for x, y in probe(cols, rows):                       # nœuds manquants du réseau existant
        new.append(type(tpl)(x, y, w, h, 0.9))
    for x in ext_cols:                                   # colonne ou rangée de plus : au moins 3 tables sinon on ignore
        for fx, fy in probe([x], rows, keep_min=3):
            new.append(type(tpl)(fx, fy, w, h, 0.9))
    for y in ext_rows:
        for fx, fy in probe(cols, [y], keep_min=3):
            new.append(type(tpl)(fx, fy, w, h, 0.9))
    # pas de doublon avec ce qui existe déjà ou entre candidats
    out = []
    for n in new:
        if all(abs(n.cx - o.cx) > 0.5 * w or abs(n.cy - o.cy) > 0.5 * h for o in out):
            out.append(n)
    return out
