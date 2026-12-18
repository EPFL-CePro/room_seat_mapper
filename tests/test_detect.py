import csv
import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from room_seat_mapper.batch import process_room, run
from room_seat_mapper.detect import Options, detect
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


def test_crop_option_filters_points():
    det = detect(np.array(synthetic_plan()), Options(crop=(0, 0, 400, 700)))
    assert len(det.points) == 8  # 2 colonnes × 4 rangées


@pytest.fixture
def project(tmp_path):
    (tmp_path / "images").mkdir()
    synthetic_plan().convert("RGB").save(tmp_path / "images" / "S1.jpg", quality=95)
    return tmp_path


def test_process_room_writes_three_outputs(project):
    r = process_room(project, "S1", {})
    assert r.status == "ok", r
    room = load_room(project / "rooms" / "S1.room.json")
    assert room["status"] == "todo" and len(room["points"]) == 12
    assert sorted(p["label"] for p in room["points"]) == list(range(1, 13))
    assert all(p["source"] == "auto" for p in room["points"])
    rows = list(csv.DictReader(open(project / "coords" / "S1.csv")))
    assert [int(r["label"]) for r in rows] == list(range(1, 13))
    assert (project / "check" / "S1.jpg").exists()
    assert Image.open(project / "check" / "S1.jpg").size == (800, 700)
    assert [p.name for p in (project / "coords").iterdir()] == ["S1.csv"]   # coords/ = CSV seulement


def test_process_room_webp_with_transparency(tmp_path):
    """Plan WebP à fond transparent : détecté comme sur fond blanc, contrôle toujours en JPEG."""
    (tmp_path / "images").mkdir()
    plan = synthetic_plan()
    rgba = Image.new("RGBA", plan.size, (0, 0, 0, 0))
    rgba.putalpha(Image.eval(plan, lambda v: 255 - v))   # traits noirs opaques, reste transparent
    rgba.save(tmp_path / "images" / "W1.webp", lossless=True)
    assert run(tmp_path, None, None)[0].status == "ok"
    room = load_room(tmp_path / "rooms" / "W1.room.json")
    assert room["image"]["file"] == "W1.webp" and len(room["points"]) == 12
    assert Image.open(tmp_path / "check" / "W1.jpg").format == "JPEG"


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
    assert room["status"] == "todo" and room["note"] == "amphi à sièges" and room["points"] == []
    assert not (project / "coords").exists()


def test_empty_detection_writes_no_csv(project):
    Image.new("RGB", (300, 300), "white").save(project / "images" / "V.jpg")
    r = process_room(project, "V", {})
    assert r.status == "empty"
    assert load_room(project / "rooms" / "V.room.json")["status"] == "todo"
    assert not (project / "coords" / "V.csv").exists()


@pytest.mark.parametrize("edit", ["done", "manual"])
def test_never_overwrites_edited_rooms_without_force(project, edit):
    process_room(project, "S1", {})
    path = project / "rooms" / "S1.room.json"
    room = load_room(path)
    if edit == "done":
        room["status"] = "done"
    else:
        room["points"][0]["source"] = "manual"
        room["points"][0]["x"] = 42
    save_room(path, room)
    before = path.read_text()
    assert process_room(project, "S1", {}).status == "kept"
    assert path.read_text() == before
    assert process_room(project, "S1", {}, force=True).status == "ok"
    assert path.read_text() != before


def test_comment_survives_redetection(project):
    """Le commentaire saisi dans l'application est conservé par --force et par un skip."""
    process_room(project, "S1", {})
    path = project / "rooms" / "S1.room.json"
    room = load_room(path)
    room["comment"] = "Table 7 cassée"
    save_room(path, room)
    assert process_room(project, "S1", {}, force=True).status == "ok"
    assert load_room(path)["comment"] == "Table 7 cassée"
    assert process_room(project, "S1", {"skip": "fermée"}, force=True).status == "skipped"
    room = load_room(path)
    assert (room["comment"], room["note"]) == ("Table 7 cassée", "fermée")
    room = load_room(path); room.pop("comment"); save_room(path, room)
    process_room(project, "S1", {}, force=True)
    assert "comment" not in load_room(path)                      # pas de champ vide ajouté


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


# --- recollage de fragments et complétion de grille ---------------------------------------------------------

def plan_with_cut_column(lines_x, cols=5, rows=4):
    """Grille de tables dont la colonne centrale est traversée de bout en bout par des traits verticaux (axe de cote)."""
    img = synthetic_plan(cols, rows, size=(1000, 700))
    d = ImageDraw.Draw(img)
    for x in lines_x:
        d.line((x, 60, x, 560), fill=0, width=2)
    return img


def test_default_options_recolle_et_complete():
    o = Options()
    assert o.merge is True and o.complete is True


def test_table_coupee_en_deux_par_un_trait_est_recollee():
    img = np.array(plan_with_cut_column([468]))          # colonne centrale x = 420..516, trait au milieu
    assert len(detect(img, Options(merge=False, complete=False)).points) == 16   # 4 tables perdues
    assert len(detect(img, Options(complete=False)).points) == 20                # le recollage suffit
    assert len(detect(img, Options()).points) == 20


def test_la_completion_seule_retrouve_une_table_dont_un_fragment_est_trop_petit_pour_etre_vu():
    img = np.array(plan_with_cut_column([440]))          # fragment gauche de 17 px : ignoré par la détection
    assert len(detect(img, Options(merge=False, complete=False)).points) == 16
    assert len(detect(img, Options(complete=False)).points) == 16                # le recollage ne le voit pas
    assert len(detect(img, Options(merge=False)).points) == 20                   # la complétion de grille, si


def test_un_rectangle_isole_a_cote_de_la_grille_n_est_pas_une_place():
    pil = synthetic_plan(3, 4)
    ImageDraw.Draw(pil).rectangle((100 + 3 * 160, 100, 100 + 3 * 160 + 96, 148), outline=0, width=3)
    det = detect(np.array(pil), Options())
    assert len(det.points) == 12 and det.teacher_desk is not None                # pris pour le bureau, pas pour une place


def test_complete_n_invente_pas_de_table_dans_le_vide():
    pil = synthetic_plan(5, 4, size=(1000, 700))
    ImageDraw.Draw(pil).rectangle((95, 95, 205, 160), fill=255)                  # on efface le contour de la table (0,0)
    assert len(detect(np.array(pil), Options()).points) == 19


def test_complete_ignore_les_petites_grilles():
    from room_seat_mapper.grid import complete_grid
    assert complete_grid(np.full((100, 100), 255, np.uint8), [], 96, 48) == []


def test_configuration_par_defaut_fournie_avec_le_paquet(tmp_path):
    from room_seat_mapper.batch import DEFAULT_CONFIG, load_config
    cfg = load_config(tmp_path / "absent.json")
    assert DEFAULT_CONFIG.exists() and cfg["BS_270"]["split"] == "y" and cfg["MA_A1_10"]["desk"] == [136, 64]
    own = tmp_path / "rooms.json"
    own.write_text('{"X": {"skip": "test"}}')
    assert load_config(own) == {"X": {"skip": "test"}}   # le fichier du projet remplace la configuration par défaut


# --- non-régression sur de vrais plans (résultats vérifiés à l'œil sur les images de contrôle) -----------------

REAL = {  # salle: (places, côté de départ ou None si non vérifié)
    "SG_0211": (56, "bottom"),   # dernière table de chaque rangée collée au mur, coupée par l'axe de cote
    "BS_170": (50, None),
    "BS_160": (50, None),
    "BS_270": (36, "bottom"),    # + split : la rangée de la salle voisine (au-dessus de « T.N. ») est exclue
    "BS_260": (36, "bottom"),    # + split : la salle du bas (sous « T.N. ») est exclue
    "CO_021": (50, None),
    "CM_1106": (32, None),
    "GR_A3_32": (29, None),      # rangée coupée par une cote retrouvée ; salle du bas exclue
    "CH_B3_30": (34, None),
    "MA_A1_10": (26, None),      # 1 place par table (et non par chaise) ; marches d'escalier exclues
    "AAC_231": (72, None),       # aucune fausse table dans l'escalier
}


@pytest.mark.parametrize("name", sorted(REAL))
def test_vrais_plans(name):
    from room_seat_mapper.batch import load_config
    path = PROTO / "map" / f"{name}.jpg"
    if not path.exists():
        pytest.skip("prototype absent")
    det = detect(np.array(Image.open(path).convert("L")), Options.from_config(load_config(None).get(name, {})))
    places, start = REAL[name]
    assert len(det.points) == places
    if start:
        assert det.start == start


def test_rooms_in_natural_order(tmp_path):
    from room_seat_mapper.batch import list_rooms, natural_key
    (tmp_path / "images").mkdir()
    for n in ("CM_1_105", "CM_1_2", "CM_1_1", "cm_1_3", "CE_1_6", "2B"):
        (tmp_path / "images" / f"{n}.jpg").write_bytes(b"x")
    assert list_rooms(tmp_path) == ["2B", "CE_1_6", "CM_1_1", "CM_1_2", "cm_1_3", "CM_1_105"]
    assert sorted(["b10", "B2", "a"], key=natural_key) == ["a", "B2", "b10"]
