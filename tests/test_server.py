import http.client
import json
import socket
import threading
import urllib.error
import urllib.request

import pytest

from room_seat_mapper.roomfile import new_room
from room_seat_mapper.server import MARKER, make_server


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
