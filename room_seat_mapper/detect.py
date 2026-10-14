"""Détection automatique des places d'un plan à tables orthogonales.

Fonctions pures (pas d'E/S) : `detect(gray, options)` prend l'image en niveaux de gris et renvoie les centres
de tables, non numérotés. Une place = le centre d'une zone blanche fermée de la taille modale des tables.
Port de prototype/room_coords.py ; la numérotation est faite à part (numbering.snake).
"""
from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np
from scipy import ndimage as ndi

from .grid import complete_grid

WHITE = 170          # seuil de « blanc » sur l'image en niveaux de gris
MIN_SIDE, MAX_SIDE = 20, 600


@dataclass(eq=False)  # identité, pas égalité de valeurs : on compare des blobs précis
class Blob:
    cx: float
    cy: float
    w: float
    h: float
    fill: float


@dataclass
class Options:
    """Réglages d'un lot pour une salle (équivalent des clés de prototype/rooms.json)."""
    thin: bool = False                 # efface les traits de 1 px qui coupent les tables
    desk: tuple[float, float] | None = None   # (L, S) imposé en px, sinon taille modale
    merge: bool = True                 # recolle les tables coupées en deux par un trait (axe de cote, cloison)
    complete: bool = True              # ajoute les tables manquantes du réseau dont le contour est dessiné
    crop: tuple[float, float, float, float] | None = None  # x0, y0, x1, y1 : ne garder que ce rectangle
    fill: bool = False                 # comble les trous d'une grille
    split: str | None = None           # "x" | "y" : isole la salle quand le plan montre les voisines
    gap: float = 2.2                   # écart (en pas) qui sépare deux salles pour `split`
    start: str | None = None           # côté de départ imposé : right | left | top | bottom

    @classmethod
    def from_config(cls, cfg: dict) -> "Options":
        known = {k: cfg[k] for k in ("thin", "merge", "complete", "fill", "split", "gap", "start") if k in cfg}
        if cfg.get("desk"):
            known["desk"] = (float(cfg["desk"][0]), float(cfg["desk"][1]))
        if cfg.get("crop"):
            known["crop"] = tuple(float(v) for v in cfg["crop"])
        return cls(**known)


@dataclass
class Detection:
    points: list[tuple[float, float]]
    model: tuple[float, float] | None       # (L, S) de la table
    teacher_desk: tuple[float, float] | None  # centre du bureau enseignant détecté
    start: str                               # côté de départ de la numérotation
    note: str = ""
    extent: tuple[float, float, float, float] | None = None  # x0, y0, x1, y1 des tables (+ bureau)


def blobs(gray: np.ndarray, thin: bool = False) -> list[Blob]:
    white = gray > WHITE
    if thin:
        white = ~ndi.binary_opening(~white, structure=np.ones((2, 2), bool))
    lab, _ = ndi.label(white)
    out = []
    for i, s in enumerate(ndi.find_objects(lab)):
        h = s[0].stop - s[0].start
        w = s[1].stop - s[1].start
        if min(w, h) < MIN_SIDE or max(w, h) > MAX_SIDE:
            continue
        fill = (lab[s] == i + 1).sum() / (w * h)
        out.append(Blob((s[1].start + s[1].stop) / 2, (s[0].start + s[0].stop) / 2, w, h, fill))
    return out


def modal_desk(bl: list[Blob]) -> tuple[float, float] | None:
    c = [b for b in bl if b.fill > .35 and 1.5 < max(b.w, b.h) / min(b.w, b.h) < 2.8]
    if not c:
        return None
    keys = [(round(max(b.w, b.h) / 8), round(min(b.w, b.h) / 8)) for b in c]
    best = max(set(keys), key=keys.count)
    return best[0] * 8, best[1] * 8


def cluster(vals, tol: float) -> list[list[int]]:
    idx = np.argsort(vals)
    groups: list[list[int]] = []
    last = None
    for i in idx:
        if last is None or vals[i] - last > tol:
            groups.append([])
        groups[-1].append(int(i))
        last = vals[i]
    return groups


def fill_grid(desks: list[Blob], S: float) -> list[Blob]:
    """Rangée coupée par un trait épais : dans une colonne, un écart ≈ 2 × pas reçoit une table au milieu."""
    tol = .35 * S
    gs = cluster(np.array([b.cx for b in desks]), tol)
    new = []
    for g in gs:
        col = sorted((desks[i] for i in g), key=lambda b: b.cy)
        if len(col) < 4:
            continue
        d = [y.cy - x.cy for x, y in zip(col, col[1:])]
        pitch = float(np.median(d))
        if pitch < 1.1 * S:
            continue
        for x, y, dd in zip(col, col[1:], d):
            k = round(dd / pitch)
            if k >= 2 and abs(dd / pitch - k) < .12:
                for j in range(1, k):
                    new.append(replace(x, cy=x.cy + dd * j / k, cx=(x.cx + y.cx) / 2))
    desks = desks + new
    # tables posées bord à bord dans une rangée : un écart ≈ k × largeur de table reçoit des tables
    rs = cluster(np.array([b.cy for b in desks]), tol)
    add = []
    for g in rs:
        row = sorted((desks[i] for i in g), key=lambda b: b.cx)
        if len(row) < 3 or np.median([b.w for b in row]) < 1.3 * np.median([b.h for b in row]):
            continue
        w = float(np.median([b.w for b in row]))
        for x, y in zip(row, row[1:]):
            dd = y.cx - x.cx
            k = round(dd / w)
            if k >= 2 and abs(dd / w - k) < .12 and k <= 2:
                for j in range(1, k):
                    add.append(replace(x, cx=x.cx + dd * j / k, cy=(x.cy + y.cy) / 2))
    return desks + add


def merge_fragments(bl: list[Blob], L: float, S: float, tol: float = .13) -> list[Blob]:
    """Recolle les morceaux d'une même table coupée par un trait (cote, mur, porte)."""
    def match(w, h):
        return (abs(w - L) < tol * L and abs(h - S) < tol * S) or (abs(h - L) < tol * L and abs(w - S) < tol * S)

    frag = [b for b in bl if b.fill > .75 and b.w * b.h < .9 * L * S and max(b.w, b.h) < 1.1 * L and min(b.w, b.h) > 12]
    used: set[int] = set()
    out: list[Blob] = []
    for _ in range(3):
        merged = False
        for i, a in enumerate(frag):
            if i in used:
                continue
            for j, b in enumerate(frag):
                if j <= i or j in used:
                    continue
                x0 = min(a.cx - a.w / 2, b.cx - b.w / 2); x1 = max(a.cx + a.w / 2, b.cx + b.w / 2)
                y0 = min(a.cy - a.h / 2, b.cy - b.h / 2); y1 = max(a.cy + a.h / 2, b.cy + b.h / 2)
                gapx = max(a.cx - a.w / 2, b.cx - b.w / 2) - min(a.cx + a.w / 2, b.cx + b.w / 2)
                gapy = max(a.cy - a.h / 2, b.cy - b.h / 2) - min(a.cy + a.h / 2, b.cy + b.h / 2)
                horiz = abs(a.cy - b.cy) <= 3 and abs(a.h - b.h) <= 4 and -1 <= gapx <= 8
                vert = abs(a.cx - b.cx) <= 3 and abs(a.w - b.w) <= 4 and -1 <= gapy <= 8
                if (horiz or vert) and match(x1 - x0, y1 - y0):
                    out.append(Blob((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, .9))
                    used |= {i, j}
                    merged = True
                    break
        if not merged:
            break
    return out


def detect(gray: np.ndarray, opts: Options | None = None) -> Detection:
    opts = opts or Options()
    bl = blobs(gray, opts.thin)
    md = opts.desk or modal_desk(bl)
    if not md:
        return Detection([], None, None, opts.start or "right", "aucune table détectée")
    L, S = md

    def ok(b: Blob, t: float) -> bool:
        return abs(max(b.w, b.h) - L) < t * L and abs(min(b.w, b.h) - S) < t * S

    desks = [b for b in bl if b.fill > .35 and ok(b, .13)]
    if opts.merge:
        # un fragment recollé doit tomber près de la grille déjà détectée (écarte marches d'escalier, arcs de porte…)
        reach = 2.2 * max(L, S)
        merged = [b for b in merge_fragments(bl, L, S) if ok(b, .13)
                  and any(abs(b.cx - d.cx) <= reach and abs(b.cy - d.cy) <= reach for d in desks)]
        desks += merged
    if opts.crop:
        x0, y0, x1, y1 = opts.crop
        desks = [b for b in desks if x0 <= b.cx <= x1 and y0 <= b.cy <= y1]
    if opts.fill and desks:
        desks = fill_grid(desks, S)
    if opts.complete and desks:
        extra = complete_grid(gray, desks, L, S)
        if opts.crop:   # le recadrage demandé s'applique aussi aux tables retrouvées
            x0, y0, x1, y1 = opts.crop
            extra = [b for b in extra if x0 <= b.cx <= x1 and y0 <= b.cy <= y1]
        desks = desks + extra

    # tables isolées (colonne/ligne quasi vide) = bureau enseignant de taille normale
    stragglers: list[Blob] = []
    if len(desks) >= 8:
        for key in ('cx', 'cy'):
            gs = cluster(np.array([getattr(b, key) for b in desks]), .35 * S)
            m = float(np.median([len(g) for g in gs]))
            if m >= 3:
                for g in gs:
                    if len(g) <= 0.34 * m:
                        stragglers += [desks[i] for i in g]

    if opts.split and desks:
        key = 'cx' if opts.split == 'x' else 'cy'
        grid = [b for b in desks if not any(b is t for t in stragglers)] or desks
        gs = cluster(np.array([getattr(b, key) for b in grid]), .35 * S)
        cen = sorted(np.mean([getattr(grid[i], key) for i in g]) for g in gs)
        diffs = [b - a for a, b in zip(cen, cen[1:]) if b - a > .9 * S]
        pitch = float(np.median(diffs)) if diffs else S
        thr = opts.gap * pitch
        cuts = [(a + b) / 2 for a, b in zip(cen, cen[1:]) if b - a > thr]
        edges = [-1e9] + cuts + [1e9]

        def grp(b: Blob) -> int:
            return next(i for i in range(len(edges) - 1) if edges[i] <= getattr(b, key) < edges[i + 1])

        st_ids = {id(t) for t in stragglers}
        counts: dict[int, int] = {}
        for b in desks:
            if id(b) not in st_ids:
                counts[grp(b)] = counts.get(grp(b), 0) + 1
        keep = max(counts, key=counts.get)
        desks = [b for b in desks if grp(b) == keep]
        kept = {id(b) for b in desks}
        stragglers = [t for t in stragglers if id(t) in kept]
    desks = [b for b in desks if not any(b is t for t in stragglers)]

    # bureau enseignant : grosse table hors modèle, proche des tables
    tea: Blob | None = None
    if desks:
        X0 = min(b.cx for b in desks) - L; X1 = max(b.cx for b in desks) + L
        Y0 = min(b.cy for b in desks) - L; Y1 = max(b.cy for b in desks) + L
        c = [b for b in bl if b.fill > .45 and 1.25 < max(b.w, b.h) / min(b.w, b.h) < 3
             and 1.3 * L * S < b.w * b.h < 4 * L * S and X0 < b.cx < X1 and Y0 < b.cy < Y1
             # pas un amas de fragments posé sur une table déjà retenue (recollée ou retrouvée par la grille)
             and not any(abs(b.cx - d.cx) < d.w / 2 and abs(b.cy - d.cy) < d.h / 2 for d in desks)]
        if c:
            tea = max(c, key=lambda b: b.w * b.h)
        if not tea and stragglers:
            mx = np.mean([d.cx for d in desks]); my = np.mean([d.cy for d in desks])
            tea = max(stragglers, key=lambda b: abs(b.cx - mx) + abs(b.cy - my))

    start = opts.start
    if not start:
        if tea and desks:
            mx = np.mean([b.cx for b in desks]); my = np.mean([b.cy for b in desks])
            dx = (tea.cx - mx) / max(1, np.ptp([b.cx for b in desks]) / 2 + 1)
            dy = (tea.cy - my) / max(1, np.ptp([b.cy for b in desks]) / 2 + 1)
            start = ('right' if dx > 0 else 'left') if abs(dx) >= abs(dy) else ('bottom' if dy > 0 else 'top')
        else:
            start = 'right'

    extent = None
    if desks:
        xs = [b.cx for b in desks] + ([tea.cx] if tea else [])
        ys = [b.cy for b in desks] + ([tea.cy] if tea else [])
        extent = (min(xs), min(ys), max(xs), max(ys))
    return Detection(
        points=[(b.cx, b.cy) for b in desks],
        model=(float(L), float(S)),
        teacher_desk=(tea.cx, tea.cy) if tea else None,
        start=start,
        note="" if desks else "aucune table retenue",
        extent=extent,
    )


def propose_room_area(det: Detection, width: int, height: int) -> list[list[float]] | None:
    """Rectangle englobant des tables (et du bureau), élargi d'une demi-table, borné à l'image."""
    if det.extent is None or det.model is None:
        return None
    pad = det.model[0]  # centre → bord de table (L/2) + marge d'une demi-table (L/2)
    x0, y0, x1, y1 = det.extent
    x0, x1 = max(0.0, x0 - pad), min(float(width), x1 + pad)
    y0, y1 = max(0.0, y0 - pad), min(float(height), y1 + pad)
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
