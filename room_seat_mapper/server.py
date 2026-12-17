"""Serveur local : sert l'application (app/dist) et donne accès au dossier de projet en lecture et écriture.

Il remplace la fenêtre de choix de dossier du navigateur (utile quand elle ne fonctionne pas) et permet
l'enregistrement direct dans tous les navigateurs. Uniquement pour 127.0.0.1 ; aucune dépendance.

  GET  /api/project                   salles : nom, fichier image, contenu du room.json (ou null)
  GET  /api/changes                   {"generation": n} : n augmente à chaque changement extérieur des fichiers
  GET  /data/images/<fichier>         plan d'une salle
  PUT  /data/rooms/<salle>.room.json  état de travail (validé avant écriture)
  PUT  /data/coords/<salle>.csv       résultat x,y,label
  PUT  /data/check/<salle>.jpg        image de contrôle
  GET  /...                           application statique

Garde-fous : noms de fichiers stricts (pas de sous-dossier ni de « .. »), seules ces trois destinations sont
inscriptibles, en-tête Host contrôlé (contre le « DNS rebinding »), PUT non autorisés depuis un autre site (pas
d'en-têtes CORS), taille limitée, écriture atomique.
"""
from __future__ import annotations

import json
import mimetypes
import os
import re
import tempfile
import threading
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

from .roomfile import RoomFileError, check_room

NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*$")
WRITABLE = {"rooms": ".room.json", "coords": ".csv", "check": ".jpg"}
IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp")
mimetypes.add_type("image/webp", ".webp")  # absent de certaines tables système (Python < 3.13)
MAX_BODY = 32 * 1024 * 1024
MARKER = b'<meta name="room-seat-mapper-server" content="1">'  # l'application ne cherche le serveur de projet que si elle le voit


def list_project(project: Path) -> list[dict]:
    """[{name, image, room}] triées par nom ; `room` = texte du room.json s'il existe, sinon None."""
    out = []
    images = project / "images"
    for p in sorted(images.iterdir() if images.is_dir() else [], key=lambda p: p.name):
        if p.is_file() and p.suffix.lower() in IMAGE_EXT and NAME_RE.match(p.name):
            room = project / "rooms" / f"{p.stem}.room.json"
            out.append({"name": p.stem, "image": p.name,
                        "room": room.read_text(encoding="utf-8") if room.is_file() else None})
    return out


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


class ChangeWatcher:
    """Détecte les modifications de fichiers faites hors de l'application (plans ajoutés, détection relancée, application
    reconstruite…) pour que la page se recharge. Les écritures du serveur lui-même ne comptent pas (sinon chaque
    enregistrement automatique rechargerait la page) : elles passent par `own_write`, sous le même verrou que `poll`."""

    def __init__(self, dirs: list[Path]):
        self.dirs = dirs
        self.lock = threading.Lock()
        self.generation = 0
        self.fingerprint = self._scan()

    def _scan(self) -> int:
        items = []
        for d in self.dirs:
            for p in d.rglob("*") if d.is_dir() else []:
                if p.name.startswith(".") or p.name.endswith(".tmp"):   # fichiers cachés, écritures atomiques en cours
                    continue
                try:
                    st = p.stat()
                except OSError:  # supprimé pendant le parcours
                    continue
                if p.is_file():
                    items.append((str(p), st.st_mtime_ns, st.st_size))
        return hash(tuple(sorted(items)))

    def poll(self) -> int:
        with self.lock:
            fp = self._scan()
            if fp != self.fingerprint:
                self.fingerprint = fp
                self.generation += 1
            return self.generation

    def own_write(self, path: Path, data: bytes) -> None:
        with self.lock:
            atomic_write(path, data)
            self.fingerprint = self._scan()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, project: Path, port: int, **kwargs):
        self.project = project
        self.port = port
        super().__init__(*args, **kwargs)

    def log_message(self, format, *args):  # silencieux : le terminal reste lisible
        pass

    # --- utilitaires
    def _send(self, status: int, body: bytes = b"", ctype: str = "text/plain; charset=utf-8") -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _host_ok(self) -> bool:
        return self.headers.get("Host") in (f"127.0.0.1:{self.port}", f"localhost:{self.port}")

    def _route(self) -> list[str]:
        return [p for p in self.path.split("?", 1)[0].split("/") if p != ""]

    # --- lecture
    def do_GET(self) -> None:
        if not self._host_ok():
            return self._send(HTTPStatus.FORBIDDEN, "hôte refusé".encode())
        parts = self._route()
        if parts == ["api", "project"]:
            body = json.dumps({"rooms": list_project(self.project)}, ensure_ascii=False).encode()
            return self._send(HTTPStatus.OK, body, "application/json; charset=utf-8")
        if parts == ["api", "changes"]:
            body = json.dumps({"generation": self.server.watcher.poll()}).encode()
            return self._send(HTTPStatus.OK, body, "application/json; charset=utf-8")
        if len(parts) == 3 and parts[:2] == ["data", "images"]:
            name = unquote(parts[2])
            path = self.project / "images" / name
            if not (NAME_RE.match(name) and name.lower().endswith(IMAGE_EXT) and path.is_file()):
                return self._send(HTTPStatus.NOT_FOUND, "introuvable".encode())
            return self._send(HTTPStatus.OK, path.read_bytes(), mimetypes.guess_type(name)[0] or "application/octet-stream")
        if parts[:1] == ["data"] or parts[:1] == ["api"]:
            return self._send(HTTPStatus.NOT_FOUND, "introuvable".encode())
        index = Path(self.directory) / "index.html"
        if parts in ([], ["index.html"]) and index.is_file():
            html = index.read_bytes().replace(b"</head>", MARKER + b"</head>", 1)
            return self._send(HTTPStatus.OK, html, "text/html; charset=utf-8")
        super().do_GET()

    do_HEAD = do_GET

    # --- écriture
    def do_PUT(self) -> None:
        if not self._host_ok():
            return self._send(HTTPStatus.FORBIDDEN, "hôte refusé".encode())
        parts = self._route()
        if len(parts) != 3 or parts[0] != "data" or parts[1] not in WRITABLE:
            return self._send(HTTPStatus.FORBIDDEN, "destination non inscriptible".encode())
        sub, name = parts[1], unquote(parts[2])
        if not NAME_RE.match(name) or not name.endswith(WRITABLE[sub]) or name == WRITABLE[sub]:
            return self._send(HTTPStatus.BAD_REQUEST, "nom de fichier invalide".encode())
        length = self.headers.get("Content-Length")
        if length is None or not length.isdigit():
            return self._send(HTTPStatus.LENGTH_REQUIRED, "Content-Length requis".encode())
        if int(length) > MAX_BODY:
            return self._send(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "fichier trop gros".encode())
        body = self.rfile.read(int(length))
        if sub == "rooms":
            try:
                check_room(json.loads(body.decode("utf-8")))
            except (ValueError, UnicodeDecodeError, RoomFileError) as e:  # RoomFileError est une ValueError
                return self._send(HTTPStatus.BAD_REQUEST, f"room.json invalide : {e}".encode())
        self.server.watcher.own_write(self.project / sub / name, body)
        self._send(HTTPStatus.NO_CONTENT)


def make_server(project: Path, static: Path, port: int) -> ThreadingHTTPServer:
    handler = partial(Handler, project=project.resolve(), port=port, directory=str(static))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    server.watcher = ChangeWatcher([project / "images", project / "rooms", static])  # type: ignore[attr-defined]
    return server


def serve(project: Path, static: Path, port: int) -> None:
    server = make_server(project, static, port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
