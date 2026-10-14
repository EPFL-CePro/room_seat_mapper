import csv
import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from room_seat_mapper.batch import process_room, run
from room_seat_mapper.detect import Options, detect, propose_room_area
from room_seat_mapper.roomfile import load_room, save_room

ROOT = Path(__file__).parent.parent
PROTO = ROOT / "prototype"


def synthetic_plan(cols=3, rows=4, L=96, S=48, pitch_x=160, pitch_y=100, size=(800, 700)) -> Image.Image:
    """Fond blanc, tables = rectangles blancs cerclés de noir (L horizontal × S vertical)."""
    img = Image.new("L", size, 255)
    d = ImageDraw.Draw(img)
    for c in range(cols):
        for r in range(rows):
            x0, y0 = 100 + c * pitch_x, 100 + r * pitch_y
            d.rectangle((x0, y0, x0 + L, y0 + S), outline=0, width=3)
    return img


def test_detect_synthetic_grid():
    det = detect(np.array(synthetic_plan()))
    assert len(det.points) == 12
    assert det.model is not None and abs(det.model[0] - 96) <= 8 and abs(det.model[1] - 48) <= 8
    xs = sorted({round(x / 10) * 10 for x, _ in det.points})
    assert len(xs) == 3
    assert det.start == "right"   # pas de bureau détectable : repli


def test_detect_empty_image():
    det = detect(np.full((200, 200), 255, np.uint8))
    assert det.points == [] and det.note == "aucune table détectée"
    assert propose_room_area(det, 200, 200) is None


def test_crop_option_filters_points():
    det = detect(np.array(synthetic_plan()), Options(crop=(0, 0, 400, 700)))
    assert len(det.points) == 8  # 2 colonnes × 4 rangées


def test_room_area_is_clamped_to_image():
    det = detect(np.array(synthetic_plan()))
    area = propose_room_area(det, 800, 700)
    xs = [p[0] for p in area]
    ys = [p[1] for p in area]
    assert min(xs) >= 0 and max(xs) <= 800 and min(ys) >= 0 and max(ys) <= 700
    assert min(xs) < 150 and max(xs) > 380     # englobe les tables


@pytest.fixture
def project(tmp_path):
    (tmp_path / "images").mkdir()
    synthetic_plan().convert("RGB").save(tmp_path / "images" / "S1.jpg", quality=95)
    return tmp_path


def test_process_room_writes_three_outputs(project):
    r = process_room(project, "S1", {})
    assert r.status == "ok", r
    room = load_room(project / "rooms" / "S1.room.json")
    assert room["status"] == "auto" and len(room["points"]) == 12
    assert sorted(p["label"] for p in room["points"]) == list(range(1, 13))
    assert all(p["source"] == "auto" for p in room["points"])
    rows = list(csv.DictReader(open(project / "coords" / "S1.csv")))
    assert [int(r["label"]) for r in rows] == list(range(1, 13))
    assert (project / "check" / "S1.jpg").exists()
    assert Image.open(project / "check" / "S1.jpg").size == (800, 700)
    assert [p.name for p in (project / "coords").iterdir()] == ["S1.csv"]   # coords/ = CSV seulement


def test_snake_order_on_synthetic_grid(project):
    process_room(project, "S1", {"start": "left"})
    room = load_room(project / "rooms" / "S1.room.json")
    first_col = [p for p in room["points"] if p["label"] <= 4]
    assert len({round(p["x"] / 10) for p in first_col}) == 1                      # 1re colonne d'abord
    assert [p["y"] for p in first_col] == sorted(p["y"] for p in first_col)       # de haut en bas
    second = sorted((p for p in room["points"] if 5 <= p["label"] <= 8), key=lambda p: p["label"])
    assert [p["y"] for p in second] == sorted((p["y"] for p in second), reverse=True)  # serpentin


def test_skip_option(project):
    r = process_room(project, "S1", {"skip": "amphi à sièges"})
    assert r.status == "skipped"
    room = load_room(project / "rooms" / "S1.room.json")
    assert room["status"] == "skipped" and room["note"] == "amphi à sièges" and room["points"] == []
    assert not (project / "coords").exists()


def test_empty_detection_writes_no_csv(project):
    Image.new("RGB", (300, 300), "white").save(project / "images" / "V.jpg")
    r = process_room(project, "V", {})
    assert r.status == "empty"
    assert load_room(project / "rooms" / "V.room.json")["status"] == "todo"
    assert not (project / "coords" / "V.csv").exists()


@pytest.mark.parametrize("edit", ["validated", "manual"])
def test_never_overwrites_edited_rooms_without_force(project, edit):
    process_room(project, "S1", {})
    path = project / "rooms" / "S1.room.json"
    room = load_room(path)
    if edit == "validated":
        room["status"] = "validated"
    else:
        room["points"][0]["source"] = "manual"
        room["points"][0]["x"] = 42
    save_room(path, room)
    before = path.read_text()
    assert process_room(project, "S1", {}).status == "kept"
    assert path.read_text() == before
    assert process_room(project, "S1", {}, force=True).status == "ok"
    assert path.read_text() != before


def test_run_isolates_failures(project):
    (project / "images" / "BAD.jpg").write_bytes(b"pas une image")
    results = {r.name: r.status for r in run(project, None, None)}
    assert results == {"BAD": "error", "S1": "ok"}


def test_missing_image_is_reported(project):
    assert process_room(project, "NOPE", {}).status == "error"


@pytest.mark.skipif(not (PROTO / "map" / "AAC_014.jpg").exists(), reason="prototype absent")
def test_matches_prototype_on_real_room(tmp_path):
    """Régression : mêmes places et mêmes numéros que le prototype (à 1 px près, arrondi différent)."""
    (tmp_path / "images").mkdir()
    (tmp_path / "images" / "AAC_014.jpg").symlink_to(PROTO / "map" / "AAC_014.jpg")
    cfg = json.loads((PROTO / "rooms.json").read_text())["AAC_014"]
    assert process_room(tmp_path, "AAC_014", cfg).status == "ok"
    new = [(int(r["x"]), int(r["y"]), int(r["label"])) for r in csv.DictReader(open(tmp_path / "coords" / "AAC_014.csv"))]
    old = [(int(r["x"]), int(r["y"]), int(r["label"])) for r in csv.DictReader(open(PROTO / "coords" / "AAC_014.csv"))]
    assert len(new) == len(old) == 30
    assert all(a[2] == b[2] and abs(a[0] - b[0]) <= 1 and abs(a[1] - b[1]) <= 1 for a, b in zip(new, old))
