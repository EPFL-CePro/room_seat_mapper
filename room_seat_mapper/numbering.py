"""Numérotation des places : serpentin par rangées (droites ou courbes) et sélection « une place sur N ».

Fonctions pures, sans I/O. L'implémentation TypeScript (app/src/numbering) doit donner exactement les
mêmes résultats : les cas de `tests/vectors/numbering.json` sont consommés par les deux.

Une rangée continue à travers les allées : seule la coordonnée « clé » compte pour regrouper les places,
pas l'écart le long de la rangée.
"""
from __future__ import annotations

import math
from typing import NamedTuple, Sequence

STRAIGHT_STARTS = ("right", "left", "top", "bottom")
RADIAL_STARTS = ("inner", "outer")


class Point(NamedTuple):
    id: str
    x: float
    y: float


def default_tol(short_side: float) -> float:
    """Tolérance de regroupement en rangée : 0,35 × petite dimension du modèle (table ou siège)."""
    return 0.35 * short_side


def _cluster(keys: Sequence[tuple[float, str]], tol: float) -> list[list[int]]:
    """Regroupement 1D : une nouvelle rangée commence quand l'écart avec la valeur précédente dépasse `tol`."""
    order = sorted(range(len(keys)), key=lambda i: keys[i])
    groups: list[list[int]] = []
    last: float | None = None
    for i in order:
        if last is None or keys[i][0] - last > tol:
            groups.append([])
        groups[-1].append(i)
        last = keys[i][0]
    return groups


def _wrap(a: float) -> float:
    return math.atan2(math.sin(a), math.cos(a))


def snake(
    points: Sequence[Point],
    *,
    start: str,
    tol: float,
    direction: str = "asc",
    rows: str = "straight",
    center: tuple[float, float] | None = None,
) -> dict[str, int]:
    """Renvoie {id: label} (labels 1..N) pour une numérotation en serpentin.

    rows="straight" : `start` ∈ right/left (colonnes : clé x, tri interne par y) ou top/bottom (rangées :
    clé y, tri interne par x). Les rangées sont parcourues depuis le côté `start`.
    rows="radial" : `start` ∈ inner/outer (rangée la plus proche / la plus éloignée de `center` en premier) ;
    clé = distance au centre, tri interne par angle (atan2 en coordonnées image, y vers le bas).
    `direction` ("asc"/"desc") est le sens de la 1re rangée sur la coordonnée interne ; les rangées
    suivantes alternent. Égalités départagées par `id`.
    """
    if direction not in ("asc", "desc"):
        raise ValueError(f"direction inconnue : {direction!r}")
    if rows == "straight":
        if start not in STRAIGHT_STARTS:
            raise ValueError(f"start inconnu pour des rangées droites : {start!r}")
    elif rows == "radial":
        if start not in RADIAL_STARTS:
            raise ValueError(f"start inconnu pour des rangées courbes : {start!r}")
        if center is None:
            raise ValueError("rangées courbes : `center` requis")
    else:
        raise ValueError(f"rows inconnu : {rows!r}")
    if not points:
        return {}
    ids = [p.id for p in points]
    if len(set(ids)) != len(ids):
        raise ValueError("ids de points non uniques")

    if rows == "straight":
        columns = start in ("left", "right")
        key = [p.x if columns else p.y for p in points]
        inner = [p.y if columns else p.x for p in points]
        far_first = start in ("right", "bottom")
    else:
        cx, cy = center  # type: ignore[misc]
        key = [math.hypot(p.x - cx, p.y - cy) for p in points]
        ang = [math.atan2(p.y - cy, p.x - cx) for p in points]
        ref = math.atan2(sum(math.sin(a) for a in ang), sum(math.cos(a) for a in ang))
        inner = [_wrap(a - ref) for a in ang]
        far_first = start == "outer"

    groups = _cluster([(k, points[i].id) for i, k in enumerate(key)], tol)
    lines = [sorted(g, key=lambda i: (inner[i], points[i].id)) for g in groups]
    mean_key = [sum(key[i] for i in g) / len(g) for g in groups]
    order = sorted(range(len(lines)), key=lambda j: mean_key[j], reverse=far_first)

    labels: dict[str, int] = {}
    n = 1
    for rank, j in enumerate(order):
        line = lines[j]
        ascending = (direction == "asc") == (rank % 2 == 0)
        for i in line if ascending else reversed(line):
            labels[points[i].id] = n
            n += 1
    return labels


def stride_select(table_places: Sequence, stride: int) -> list:
    """Une place sur `stride`, en partant de la 1re place de la table (9 → 1,3,5,7,9 ; 8 → 1,3,5,7)."""
    if not isinstance(stride, int) or isinstance(stride, bool) or stride < 1:
        raise ValueError(f"stride invalide : {stride!r}")
    return list(table_places[::stride])
