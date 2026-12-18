import http.client
import json
import socket
import threading
import urllib.error
import urllib.request

import pytest

from room_seat_mapper.roomfile import new_room
import datetime

from room_seat_mapper.server import MARKER, RenameError, delete_room, make_server, rename_room


@pytest.fixture
def srv(tmp_path):
    project = tmp_path / "data"
    (project / "images").mkdir(parents=True)
    (project / "images" / "A.jpg").write_bytes(b"JPEGDATA")
    (project / "images" / "B.png").write_bytes(b"PNGDATA")
    (project / "images" / "C.webp").write_bytes(b"WEBPDATA")
    (project / "images" / "notes.txt").write_text("pas une image")
    (project / "rooms").mkdir()
    (project / "rooms" / "A.room.json").write_text(json.dumps(new_room("A", "A.jpg", 10, 10)), encoding="utf-8")
    (tmp_path / "secret.txt").write_text("secret")
    static = tmp_path / "dist"
    static.mkdir()
    (static / "index.html").write_text("<html><head></head>app</html>")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = make_server(project, static, port)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    yield f"http://127.0.0.1:{port}", project, port
    server.shutdown()
    server.server_close()


def call(url, method="GET", data=None):
    req = urllib.request.Request(url, data=data, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def test_project_listing_and_static(srv):
    base, _, _ = srv
    status, body = call(base + "/api/project")
    rooms = json.loads(body)["rooms"]
    assert status == 200
    assert [(r["name"], r["image"], r["room"] is not None) for r in rooms] == [("A", "A.jpg", True), ("B", "B.png", False), ("C", "C.webp", False)]
    assert call(base + "/")[1] == b"<html><head></head>app</html>".replace(b"</head>", MARKER + b"</head>")
    assert call(base + "/index.html")[1] == call(base + "/")[1]


def test_image_download_and_traversal(srv):
    base, _, _ = srv
    assert call(base + "/data/images/A.jpg") == (200, b"JPEGDATA")
    assert call(base + "/data/images/nope.jpg")[0] == 404
    with urllib.request.urlopen(base + "/data/images/C.webp") as r:
        assert (r.status, r.headers["Content-Type"], r.read()) == (200, "image/webp", b"WEBPDATA")
    assert call(base + "/data/images/notes.txt")[0] == 404
    assert call(base + "/data/images/..%2F..%2Fsecret.txt")[0] == 404
    assert call(base + "/data/rooms/A.room.json")[0] == 404   # lecture via /api/project seulement


def test_put_writes_the_three_outputs(srv):
    base, project, _ = srv
    room = json.dumps(new_room("B", "B.png", 20, 20)).encode()
    assert call(base + "/data/rooms/B.room.json", "PUT", room)[0] == 204
    assert (project / "rooms" / "B.room.json").read_bytes() == room
    assert call(base + "/data/coords/B.csv", "PUT", b"x,y,label\n")[0] == 204
    assert call(base + "/data/check/B.jpg", "PUT", b"\xff\xd8jpeg")[0] == 204
    assert (project / "coords" / "B.csv").read_text() == "x,y,label\n"
    assert (project / "check" / "B.jpg").read_bytes() == b"\xff\xd8jpeg"
    assert sorted(p.name for p in (project / "rooms").iterdir()) == ["A.room.json", "B.room.json"]  # pas de .tmp


def test_put_refuses_invalid_room_and_keeps_file(srv):
    base, project, _ = srv
    before = (project / "rooms" / "A.room.json").read_bytes()
    assert call(base + "/data/rooms/A.room.json", "PUT", b"{pas du json")[0] == 400
    bad = new_room("A", "A.jpg", 10, 10)
    bad["status"] = "nope"
    assert call(base + "/data/rooms/A.room.json", "PUT", json.dumps(bad).encode())[0] == 400
    assert (project / "rooms" / "A.room.json").read_bytes() == before


@pytest.mark.parametrize("path", [
    "/data/images/C.jpg",              # images : non inscriptible
    "/data/rooms/../x.csv",
    "/data/other/x.csv",
    "/index.html",
    "/data/coords",
])
def test_put_refuses_bad_destinations(srv, path):
    base, project, _ = srv
    assert call(base + path, "PUT", b"x")[0] in (400, 403)
    assert not (project / "C.jpg").exists() and not (project / "x.csv").exists()


@pytest.mark.parametrize("name", ["..%2Fx.csv", "a%2Fb.csv", "x.txt", ".csv", ".hidden.csv"])
def test_put_refuses_bad_names(srv, name):
    base, project, _ = srv
    assert call(f"{base}/data/coords/{name}", "PUT", b"x")[0] == 400
    assert not list(project.rglob("x.csv")) and not (project.parent / "x.csv").exists()


def test_wrong_host_header_is_refused(srv):
    _, _, port = srv
    for method, path in (("GET", "/api/project"), ("PUT", "/data/coords/Z.csv")):
        conn = http.client.HTTPConnection("127.0.0.1", port)
        conn.request(method, path, body=b"x" if method == "PUT" else None, headers={"Host": "evil.example"})
        assert conn.getresponse().status == 403
        conn.close()


def generation(base):
    status, body = call(base + "/api/changes")
    assert status == 200
    return json.loads(body)["generation"]


def test_changes_counts_external_edits_only(srv):
    base, project, _ = srv
    g0 = generation(base)
    assert generation(base) == g0                                    # rien n'a changé
    room = json.dumps(new_room("B", "B.png", 20, 20)).encode()
    assert call(base + "/data/rooms/B.room.json", "PUT", room)[0] == 204
    assert call(base + "/data/check/B.jpg", "PUT", b"\xff\xd8jpeg")[0] == 204
    assert generation(base) == g0                                    # écritures de l'application : pas de rechargement
    (project / "coords").mkdir(exist_ok=True)
    (project / "coords" / "Z.csv").write_text("x,y,label\n")
    (project / "images" / ".hidden").write_text("x")
    (project / "rooms" / "A.room.json.123.tmp").write_text("x")
    assert generation(base) == g0                                    # sorties, fichiers cachés et temporaires ignorés
    (project / "images" / "D.webp").write_bytes(b"NEW")
    assert generation(base) == g0 + 1                                # nouveau plan
    assert generation(base) == g0 + 1
    (project / "rooms" / "A.room.json").write_text(json.dumps(new_room("A", "A.jpg", 11, 11)))
    assert generation(base) == g0 + 2                                # room.json réécrit (ex. détection relancée)
    (project / "images" / "D.webp").unlink()
    assert generation(base) == g0 + 3                                # suppression
    (project.parent / "dist" / "index.html").write_text("<html><head></head>v2</html>")
    assert generation(base) == g0 + 4                                # application reconstruite


# --- renommage ---------------------------------------------------------------------------------------------------

def post(base, body, origin=None, ctype="application/json"):
    headers = {"Content-Type": ctype}
    if origin:
        headers["Origin"] = origin
    req = urllib.request.Request(base + "/api/rename", data=json.dumps(body).encode(), method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def full_room(project, name="A"):
    """Salle avec tous ses fichiers : image, room.json, csv, contrôle, plan numéroté."""
    for sub, fname, data in (("coords", f"{name}.csv", b"x,y,label\n"), ("check", f"{name}.jpg", b"CHECK"),
                             ("numbered", f"{name}_numbered.jpg", b"NUM")):
        (project / sub).mkdir(exist_ok=True)
        (project / sub / fname).write_bytes(data)
    room = new_room(name, f"{name}.jpg", 10, 10)
    room["comment"] = "à garder"
    (project / "rooms" / f"{name}.room.json").write_text(json.dumps(room), encoding="utf-8")


def test_rename_moves_every_file_and_updates_room(srv):
    base, project, port = srv
    full_room(project)
    g0 = generation(base)
    status, body = post(base, {"from": "A", "to": "CE_1_6"}, origin=f"http://127.0.0.1:{port}")
    assert status == 200 and json.loads(body) == {"name": "CE_1_6", "image": "CE_1_6.jpg"}
    for p in ("images/CE_1_6.jpg", "rooms/CE_1_6.room.json", "coords/CE_1_6.csv", "check/CE_1_6.jpg", "numbered/CE_1_6_numbered.jpg"):
        assert (project / p).is_file(), p
    for p in ("images/A.jpg", "rooms/A.room.json", "coords/A.csv", "check/A.jpg", "numbered/A_numbered.jpg"):
        assert not (project / p).exists(), p
    room = json.loads((project / "rooms" / "CE_1_6.room.json").read_text(encoding="utf-8"))
    assert (room["id"], room["image"]["file"], room["comment"]) == ("CE_1_6", "CE_1_6.jpg", "à garder")
    assert (project / "images" / "CE_1_6.jpg").read_bytes() == b"JPEGDATA"
    assert generation(base) == g0                                   # renommage de l'application : pas de rechargement
    names = [r["name"] for r in json.loads(call(base + "/api/project")[1])["rooms"]]
    assert "CE_1_6" in names and "A" not in names


def test_rename_without_room_file_and_with_other_extension(srv):
    _, project, _ = srv
    assert rename_room(project, "C", "D") == "D.webp"               # pas de room.json : juste l'image
    assert (project / "images" / "D.webp").is_file() and not (project / "rooms" / "D.room.json").exists()


def test_rename_refusals_change_nothing(srv):
    base, project, _ = srv
    full_room(project)
    before = sorted(str(p.relative_to(project)) for p in project.rglob("*"))
    for to, code in (("B", 409), ("bad name", 400), ("x.y", 400), ("A", 400), ("", 400)):
        status, _ = post(base, {"from": "A", "to": to})
        assert status == code, (to, status)
    assert post(base, {"from": "NOPE", "to": "Z"})[0] == 404
    (project / "coords" / "Z.csv").write_text("occupé")                # un seul fichier du nouveau nom suffit à refuser
    assert post(base, {"from": "A", "to": "Z"})[0] == 409
    (project / "coords" / "Z.csv").unlink()
    assert sorted(str(p.relative_to(project)) for p in project.rglob("*")) == before


def test_rename_http_guards(srv):
    base, _, port = srv
    assert post(base, {"from": "A", "to": "Q"}, origin="http://evil.example")[0] == 403
    assert post(base, {"from": "A", "to": "Q"}, ctype="text/plain")[0] == 415
    req = urllib.request.Request(base + "/api/rename", data=b"{oops", method="POST", headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req)
        raise AssertionError("aurait dû échouer")
    except urllib.error.HTTPError as e:
        assert e.code == 400


def test_rename_rolls_back_on_failure(srv, monkeypatch):
    _, project, _ = srv
    full_room(project)
    import room_seat_mapper.server as server_mod
    real = server_mod.atomic_write
    def boom(path, data):
        if path.name.endswith(".room.json"):
            raise OSError("disque plein")
        return real(path, data)
    monkeypatch.setattr(server_mod, "atomic_write", boom)
    with pytest.raises(RenameError):
        rename_room(project, "A", "Z")
    monkeypatch.setattr(server_mod, "atomic_write", real)
    for p in ("images/A.jpg", "rooms/A.room.json", "coords/A.csv", "check/A.jpg", "numbered/A_numbered.jpg"):
        assert (project / p).is_file(), p
    assert not any(p.stem.startswith("Z") for p in project.rglob("*"))


def test_rename_case_only(srv):
    _, project, _ = srv
    full_room(project, "lab")
    (project / "images" / "lab.jpg").write_bytes(b"IMG")
    assert rename_room(project, "lab", "LAB") == "LAB.jpg"
    assert sorted(p.name for p in (project / "images").iterdir() if p.stem.lower() == "lab") == ["LAB.jpg"]
    assert json.loads((project / "rooms" / "LAB.room.json").read_text(encoding="utf-8"))["id"] == "LAB"


# --- suppression (corbeille) ---------------------------------------------------------------------------------------

def post_delete(base, name, origin=None):
    headers = {"Content-Type": "application/json"}
    if origin:
        headers["Origin"] = origin
    req = urllib.request.Request(base + "/api/delete", data=json.dumps({"name": name}).encode(), method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def test_delete_moves_every_file_to_trash(srv):
    base, project, _ = srv
    full_room(project)
    g0 = generation(base)
    status, body = post_delete(base, "A")
    assert status == 200
    trash = json.loads(body)["trash"]
    assert trash.startswith("deleted/A-")
    for p in ("images/A.jpg", "rooms/A.room.json", "coords/A.csv", "check/A.jpg", "numbered/A_numbered.jpg"):
        assert not (project / p).exists(), p
        assert (project / trash / p).is_file(), p                  # même arborescence dans la corbeille
    assert json.loads((project / trash / "rooms" / "A.room.json").read_text(encoding="utf-8"))["comment"] == "à garder"
    assert generation(base) == g0
    assert "A" not in [r["name"] for r in json.loads(call(base + "/api/project")[1])["rooms"]]
    assert (project / "images" / "B.png").is_file()                # les autres salles ne bougent pas


def test_delete_twice_same_second_and_refusals(srv):
    base, project, _ = srv
    now = datetime.datetime(2026, 12, 18, 12, 0, 0)
    assert delete_room(project, "B", now) == "deleted/B-20261218-120000"
    (project / "images" / "B.png").write_bytes(b"NEW")
    assert delete_room(project, "B", now) == "deleted/B-20261218-120000-2"
    assert post_delete(base, "NOPE")[0] == 404
    assert post_delete(base, "../x")[0] == 400
    assert post_delete(base, "A", origin="http://evil.example")[0] == 403
    assert (project / "images" / "A.jpg").is_file()


def test_delete_rolls_back_on_failure(srv, monkeypatch):
    _, project, _ = srv
    full_room(project)
    import room_seat_mapper.server as server_mod
    real = server_mod.os.replace
    def flaky(src, dst):
        if str(src).endswith(".csv"):
            raise OSError("verrouillé")
        return real(src, dst)
    monkeypatch.setattr(server_mod.os, "replace", flaky)
    with pytest.raises(RenameError):
        delete_room(project, "A")
    monkeypatch.setattr(server_mod.os, "replace", real)
    for p in ("images/A.jpg", "rooms/A.room.json", "coords/A.csv", "check/A.jpg", "numbered/A_numbered.jpg"):
        assert (project / p).is_file(), p
