"""Serveur local : sert l'application (app/dist) et donne accès au dossier de projet en lecture et écriture.

Il remplace la fenêtre de choix de dossier du navigateur (utile quand elle ne fonctionne pas) et permet
l'enregistrement direct dans tous les navigateurs. Uniquement pour 127.0.0.1 ; aucune dépendance.

  GET  /api/project                   salles : nom, fichier image, contenu du room.json (ou null)
  GET  /api/changes                   {"generation": n} : n augmente à chaque changement extérieur des fichiers
  GET  /data/images/<fichier>         plan d'une salle
  PUT  /data/rooms/<salle>.room.json  état de travail (validé avant écriture)
  PUT  /data/coords/<salle>.csv       résultat x,y,label
  PUT  /data/check/<salle>.jpg        image de contrôle
  POST /api/rename                    {"from", "to"} : renomme tous les fichiers d'une salle → {"name", "image"}
  POST /api/delete                    {"name"} : déplace tous les fichiers d'une salle dans deleted/<salle>-<date>/ → {"trash"}
  GET  /...                           application statique

Garde-fous : noms de fichiers stricts (pas de sous-dossier ni de « .. »), seules ces trois destinations sont
inscriptibles, en-tête Host contrôlé (contre le « DNS rebinding »), PUT non autorisés depuis un autre site (pas
d'en-têtes CORS), taille limitée, écriture atomique.
"""
from __future__ import annotations

import datetime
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
ROOM_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")  # nouveau nom de salle (pas de point : c'est le nom du fichier)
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


class RenameError(ValueError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def rename_room(project: Path, old: str, new: str) -> str:
    """Renomme une salle : images/<old>.<ext>, rooms/<old>.room.json (champs `id` et `image.file` mis à jour),
    coords/<old>.csv, check/<old>.jpg et numbered/<old>_numbered.jpg s'ils existent. Tout ou rien : en cas d'échec,
    les fichiers déjà renommés reprennent leur nom. Refuse si un fichier du nouveau nom existe. Renvoie le nouveau
    nom du fichier image."""
    if not NAME_RE.match(old):
        raise RenameError(HTTPStatus.BAD_REQUEST, "nom actuel invalide")
    if not ROOM_RE.match(new):
        raise RenameError(HTTPStatus.BAD_REQUEST, "nouveau nom invalide : lettres, chiffres, « _ » et « - » (64 au plus)")
    if new == old:
        raise RenameError(HTTPStatus.BAD_REQUEST, "c'est déjà son nom")
    images_dir = project / "images"
    images = sorted(p for p in (images_dir.iterdir() if images_dir.is_dir() else [])
                    if p.is_file() and p.stem == old and p.suffix.lower() in IMAGE_EXT)
    if not images:
        raise RenameError(HTTPStatus.NOT_FOUND, f"image de « {old} » introuvable")
    moves = [(p, images_dir / f"{new}{p.suffix}") for p in images]
    for sub, suffix in (("coords", ".csv"), ("check", ".jpg"), ("numbered", "_numbered.jpg")):
        src = project / sub / f"{old}{suffix}"
        if src.is_file():
            moves.append((src, project / sub / f"{new}{suffix}"))
    room_src, room_dst = project / "rooms" / f"{old}.room.json", project / "rooms" / f"{new}.room.json"
    targets = [dst for _, dst in moves] + [room_dst]
    targets += [p for p in (images_dir.iterdir() if images_dir.is_dir() else []) if p.is_file() and p.stem == new]
    sources = [src for src, _ in moves] + [room_src]

    def same_file(a: Path, b: Path) -> bool:  # changement de casse seul sur un disque insensible à la casse
        try:
            return os.path.samefile(a, b)
        except OSError:
            return False

    for dst in targets:
        if dst.exists() and not any(same_file(dst, s) for s in sources if s.exists()):
            raise RenameError(HTTPStatus.CONFLICT, f"« {dst.relative_to(project)} » existe déjà : choisissez un autre nom")

    main_image = moves[0][1].name
    done: list[tuple[Path, Path]] = []
    room_text = None
    try:
        for src, dst in moves:
            os.replace(src, dst)
            done.append((src, dst))
        if room_src.is_file():
            room_text = room_src.read_text(encoding="utf-8")
            try:
                data = json.loads(room_text)
                if isinstance(data, dict):
                    data["id"] = new
                    if isinstance(data.get("image"), dict):
                        old_file = str(data["image"].get("file", ""))
                        match = next((dst.name for src, dst in moves if src.name == old_file), main_image)
                        data["image"]["file"] = match
                body = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
            except ValueError:  # room.json illisible : renommé tel quel (l'application le signalera)
                body = room_text.encode("utf-8")
            atomic_write(room_dst, body)
            if not same_file(room_src, room_dst):
                room_src.unlink()
    except OSError as e:
        for src, dst in reversed(done):
            try:
                os.replace(dst, src)
            except OSError:
                pass
        if room_text is not None and not room_src.exists():
            atomic_write(room_src, room_text.encode("utf-8"))
        raise RenameError(HTTPStatus.INTERNAL_SERVER_ERROR, f"échec du renommage, rien n'a changé : {e}") from e
    return main_image


TRASH = "deleted"


def room_files(project: Path, name: str) -> list[Path]:
    """Fichiers existants d'une salle : image(s) d'abord, puis rooms, coords, check, numbered."""
    images_dir = project / "images"
    out = sorted(p for p in (images_dir.iterdir() if images_dir.is_dir() else [])
                 if p.is_file() and p.stem == name and p.suffix.lower() in IMAGE_EXT)
    for sub, suffix in (("rooms", ".room.json"), ("coords", ".csv"), ("check", ".jpg"), ("numbered", "_numbered.jpg")):
        p = project / sub / f"{name}{suffix}"
        if p.is_file():
            out.append(p)
    return out


def delete_room(project: Path, name: str, now: datetime.datetime | None = None) -> str:
    """Met une salle à la corbeille : ses fichiers vont dans deleted/<salle>-<date>/<sous-dossier>/ (rien n'est
    effacé). Tout ou rien. Renvoie le dossier de corbeille, relatif au projet."""
    if not NAME_RE.match(name):
        raise RenameError(HTTPStatus.BAD_REQUEST, "nom invalide")
    files = room_files(project, name)
    if not any(p.parent.name == "images" for p in files):
        raise RenameError(HTTPStatus.NOT_FOUND, f"image de « {name} » introuvable")
    stamp = (now or datetime.datetime.now()).strftime("%Y%m%d-%H%M%S")
    trash = project / TRASH / f"{name}-{stamp}"
    k = 2
    while trash.exists():
        trash = project / TRASH / f"{name}-{stamp}-{k}"
        k += 1
    done: list[tuple[Path, Path]] = []
    try:
        for src in files:
            dst = trash / src.parent.name / src.name
            dst.parent.mkdir(parents=True, exist_ok=True)
            os.replace(src, dst)
            done.append((src, dst))
    except OSError as e:
        for src, dst in reversed(done):
            try:
                os.replace(dst, src)
            except OSError:
                pass
        raise RenameError(HTTPStatus.INTERNAL_SERVER_ERROR, f"échec de la suppression, rien n'a changé : {e}") from e
    return trash.relative_to(project).as_posix()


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

    def own_change(self, fn):
        """Modification faite par l'application elle-même (ex. renommage) : pas de rechargement."""
        with self.lock:
            try:
                return fn()
            finally:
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


    def do_POST(self) -> None:
        if not self._host_ok():
            return self._send(HTTPStatus.FORBIDDEN, "hôte refusé".encode())
        # un formulaire d'un autre site peut poster sans pré-vérification CORS : on exige JSON et la même origine
        origin = self.headers.get("Origin")
        if origin is not None and origin not in (f"http://127.0.0.1:{self.port}", f"http://localhost:{self.port}"):
            return self._send(HTTPStatus.FORBIDDEN, "origine refusée".encode())
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self._send(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "JSON attendu".encode())
        route = self._route()
        if route not in (["api", "rename"], ["api", "delete"]):
            return self._send(HTTPStatus.NOT_FOUND, "inconnu".encode())
        length = self.headers.get("Content-Length")
        if length is None or not length.isdigit() or int(length) > 4096:
            return self._send(HTTPStatus.BAD_REQUEST, "corps invalide".encode())
        try:
            req = json.loads(self.rfile.read(int(length)).decode("utf-8"))
            if route[1] == "rename":
                old, new = str(req["from"]), str(req["to"]).strip()
            else:
                name = str(req["name"])
        except (ValueError, KeyError, TypeError, UnicodeDecodeError):
            return self._send(HTTPStatus.BAD_REQUEST, "corps JSON incomplet".encode())
        try:
            if route[1] == "rename":
                image = self.server.watcher.own_change(lambda: rename_room(self.project, old, new))
                body = json.dumps({"name": new, "image": image}).encode()
            else:
                trash = self.server.watcher.own_change(lambda: delete_room(self.project, name))
                body = json.dumps({"trash": trash}).encode()
        except RenameError as e:
            return self._send(e.status, str(e).encode())
        self._send(HTTPStatus.OK, body, "application/json; charset=utf-8")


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
