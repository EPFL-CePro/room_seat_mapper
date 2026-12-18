import copy
import json
from pathlib import Path

import pytest

from room_seat_mapper.roomfile import (RoomFileError, check_room, js_round, load_room, new_room, room_to_csv,
                                       save_room, validate_room, write_csv)

VECTORS = json.loads((Path(__file__).parent / "vectors" / "csv.json").read_text(encoding="utf-8"))


def room_with(points=()):
    r = new_room("AAC_014", "AAC_014.jpg", 1000, 1000)
    r["points"] = [{"id": f"p{i}", "source": "auto", **p} for i, p in enumerate(points)]
    return r


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda c: c["name"])
def test_csv_vectors(case):
    room = room_with(case["points"])
    if case.get("error"):
        with pytest.raises(RoomFileError):
            room_to_csv(room)
    else:
        assert room_to_csv(room) == case["csv"]


def test_js_round_is_half_up_not_bankers():
    assert [js_round(v) for v in (0.5, 1.5, 2.5, 3.4999, -0.5)] == [1, 2, 3, 3, 0]


def test_new_room_is_valid():
    assert validate_room(new_room("X", "X.jpg", 10, 10)) == []


def test_validation_reports_every_problem():
    r = room_with([{"x": -1, "y": 5, "label": 1}, {"x": 5, "y": 5000, "label": 1}])
    r["status"] = "bogus"
    r["seatModel"]["stride"] = 0
    errs = validate_room(r)
    assert len(errs) == 5, errs  # status, stride, x hors image, y hors image, label en double


def test_comment_must_be_a_string():
    room = new_room("T", "T.jpg", 10, 10)
    assert validate_room({**room, "comment": "ok"}) == []
    assert "comment : chaîne requise" in validate_room({**room, "comment": 3})


def test_legacy_statuses_are_normalized():
    def status(v):
        return check_room({**new_room("X", "X.jpg", 10, 10), "status": v})["status"]
    assert [status(v) for v in ("validated", "auto", "review", "manual", "skipped", "todo", "done")] == \
        ["done", "todo", "todo", "todo", "todo", "todo", "done"]


def test_old_room_area_is_tolerated():
    assert validate_room({**new_room("X", "X.jpg", 10, 10), "roomArea": [[0, 0], [1, 1], [2, 2]]}) == []


@pytest.mark.parametrize("mutate", [
    lambda r: r.update(version=2),
    lambda r: r.update(id=""),
    lambda r: r["image"].update(width=0),
    lambda r: r["numbering"].update(rows="radial"),                    # center manquant
    lambda r: r["numbering"].update(start="inner"),                    # inner avec rangées droites
    lambda r: r.update(zones=[{"kind": "x", "polygon": []}]),
    lambda r: r["points"].append({"id": "a", "x": True, "y": 1, "label": 1, "source": "auto"}),
    lambda r: r["points"].append({"id": "a", "x": 1, "y": 1, "label": 1.5, "source": "auto"}),
    lambda r: r["points"].append({"id": "a", "x": 1, "y": 1, "label": 1, "source": "robot"}),
    lambda r: r["points"].extend([{"id": "a", "x": 1, "y": 1, "label": 1, "source": "auto"},
                                  {"id": "a", "x": 2, "y": 2, "label": 2, "source": "auto"}]),
])
def test_invalid_rooms_rejected(mutate):
    r = new_room("X", "X.jpg", 1000, 1000)
    mutate(r)
    assert validate_room(r)
    with pytest.raises(RoomFileError):
        check_room(r)


def test_radial_room_is_valid():
    r = new_room("X", "X.jpg", 1000, 1000)
    r["numbering"].update(rows="radial", start="inner", center=[500, 100])
    assert validate_room(r) == []


def test_not_an_object():
    assert validate_room([]) == ["la racine doit être un objet"]


def test_save_load_roundtrip_and_atomic(tmp_path):
    r = room_with([{"x": 10.5, "y": 20, "label": 1}])
    path = tmp_path / "rooms" / "AAC_014.room.json"
    save_room(path, r)
    assert load_room(path) == r
    assert [p.name for p in path.parent.iterdir()] == ["AAC_014.room.json"]  # pas de .tmp résiduel


def test_save_refuses_invalid_and_keeps_existing_file(tmp_path):
    path = tmp_path / "r.room.json"
    good = room_with([{"x": 1, "y": 1, "label": 1}])
    save_room(path, good)
    bad = copy.deepcopy(good)
    bad["status"] = "nope"
    with pytest.raises(RoomFileError):
        save_room(path, bad)
    assert load_room(path) == good
    assert [p.name for p in tmp_path.iterdir()] == ["r.room.json"]


def test_load_rejects_broken_json(tmp_path):
    path = tmp_path / "r.room.json"
    path.write_text("{oops", encoding="utf-8")
    with pytest.raises(RoomFileError):
        load_room(path)


def test_write_csv(tmp_path):
    r = room_with([{"x": 3, "y": 4, "label": 1}])
    write_csv(tmp_path / "coords" / "X.csv", r)
    assert (tmp_path / "coords" / "X.csv").read_text() == "x,y,label\n3,4,1\n"
