import csv
import json
import random
from pathlib import Path

import pytest

from room_seat_mapper.numbering import Point, default_tol, snake, stride_select

HERE = Path(__file__).parent
VECTORS = json.loads((HERE / "vectors" / "numbering.json").read_text(encoding="utf-8"))


def _points(raw):
    return [Point(p["id"], p["x"], p["y"]) for p in raw]


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda c: c["name"])
def test_vectors(case):
    params = dict(case["params"])
    if params.get("center") is not None:
        params["center"] = tuple(params["center"])
    assert snake(_points(case["points"]), **params) == case["expected"]


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda c: c["name"])
def test_vectors_independent_of_input_order(case):
    params = dict(case["params"])
    if params.get("center") is not None:
        params["center"] = tuple(params["center"])
    pts = _points(case["points"])
    random.Random(1).shuffle(pts)
    assert snake(pts, **params) == case["expected"]


@pytest.mark.parametrize("case", VECTORS["stride"], ids=lambda c: f"{c['places']}-sur-{c['stride']}")
def test_stride(case):
    assert stride_select(list(range(case["places"])), case["stride"]) == case["kept"]


def test_stride_invalid():
    for bad in (0, -1, 1.5, True):
        with pytest.raises(ValueError):
            stride_select([1, 2, 3], bad)


def test_empty():
    assert snake([], start="right", tol=5) == {}


@pytest.mark.parametrize("kwargs", [
    dict(start="inner", tol=5),                       # inner/outer exige des rangées courbes
    dict(start="right", tol=5, rows="radial", center=(0, 0)),
    dict(start="inner", tol=5, rows="radial"),        # centre manquant
    dict(start="right", tol=5, direction="up"),
    dict(start="right", tol=5, rows="spiral"),
])
def test_invalid_params(kwargs):
    with pytest.raises(ValueError):
        snake([Point("a", 1, 1)], **kwargs)


def test_duplicate_ids_rejected():
    with pytest.raises(ValueError):
        snake([Point("a", 1, 1), Point("a", 2, 2)], start="right", tol=5)


def test_default_tol():
    assert default_tol(60) == pytest.approx(21)


# --- salles de référence de room_plans (vérité terrain indépendante du code) ------------------------

def _reference(name):
    with open(HERE / "data" / f"{name}.csv", newline="") as fh:
        rows = [(int(r["x"]), int(r["y"]), int(r["label"])) for r in csv.DictReader(fh)]
    pts = [Point(f"p{label}", x, y) for x, y, label in rows]
    return pts, {p.id: label for p, (_, _, label) in zip(pts, rows)}


def test_reference_aac_014_tables_en_colonnes():
    pts, expected = _reference("AAC_014")
    assert snake(pts, start="right", direction="asc", tol=25) == expected


def test_reference_ce_1_1_amphi_rangees_traversant_les_allees():
    # 10 rangées de 3 + 5 + 3 places ; départ en bas à droite, 1re rangée vers la gauche
    pts, expected = _reference("CE_1_1")
    assert len(pts) == 110
    assert snake(pts, start="bottom", direction="desc", tol=35) == expected
