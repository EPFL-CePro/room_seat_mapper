"""Lot de détection : lit `images/`, écrit `rooms/`, `coords/` et `check/` d'un dossier de projet (SPEC.md §8)."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image

from .detect import Detection, Options, detect
from .numbering import Point, snake
from .render import draw_check
from .roomfile import load_room, new_room, save_room, write_csv

Image.MAX_IMAGE_PIXELS = None


@dataclass
class Result:
    name: str
    status: str   # ok | skipped | empty | kept (salle protégée) | error
    info: str

    def __str__(self) -> str:
        return f"{self.name}: {self.info}"


IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp")  # ordre de priorité si une salle a plusieurs images


def find_image(project: Path, name: str) -> Path:
    """Image de base de la salle (extension indifférente à la casse) ; `<salle>.jpg` si aucune n'existe."""
    images = project / "images"
    found = {p.suffix.lower(): p for p in (images.iterdir() if images.is_dir() else []) if p.stem == name and p.is_file()}
    return next((found[e] for e in IMAGE_EXT if e in found), images / f"{name}.jpg")


def project_paths(project: Path, name: str) -> dict[str, Path]:
    return {
        "image": find_image(project, name),
        "room": project / "rooms" / f"{name}.room.json",
        "csv": project / "coords" / f"{name}.csv",
        "check": project / "check" / f"{name}.jpg",
    }


def to_rgb(im: Image.Image) -> Image.Image:
    """RGB ; la transparence (PNG/WebP) est posée sur fond blanc, sinon elle deviendrait noire (fausses tables)."""
    if im.mode in ("RGBA", "LA", "PA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, "white")
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    return im.convert("RGB")


def natural_key(name: str) -> tuple:
    """Ordre « naturel » (comme l'application) : CM_1_2 avant CM_1_105, sans tenir compte des majuscules."""
    parts = re.split(r"(\d+)", name)
    return tuple(int(t) if i % 2 else t.lower() for i, t in enumerate(parts)), name


def list_rooms(project: Path) -> list[str]:
    return sorted({p.stem for p in (project / "images").iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXT},
                  key=natural_key)


DEFAULT_CONFIG = Path(__file__).with_name("rooms.json")


def load_config(path: Path | None) -> dict:
    """Options par salle : le fichier du projet s'il existe, sinon la configuration fournie avec le paquet."""
    if path is None or not path.exists():
        path = DEFAULT_CONFIG
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_room(name: str, image_file: str, size: tuple[int, int], det: Detection, cfg: dict) -> dict:
    """Numérote la détection (serpentin depuis le côté `det.start`) et construit le `room.json`."""
    width, height = size
    room = new_room(name, image_file, width, height)
    start = det.start
    labels = snake([Point(f"d{i}", x, y) for i, (x, y) in enumerate(det.points)],
                   start=start, tol=0.35 * det.model[1], direction="asc") if det.points else {}
    by_label = sorted((lab, det.points[int(i[1:])]) for i, lab in labels.items())
    room["points"] = [{"id": f"p{lab}", "x": x, "y": y, "label": lab, "source": "auto"} for lab, (x, y) in by_label]
    room["note"] = det.note
    room["numbering"].update(start=start, axis="columns" if start in ("left", "right") else "rows")
    room["detection"] = {
        "tool": "room_coords",
        "model": {"long": det.model[0], "short": det.model[1]} if det.model else None,
        "teacherDesk": {"x": det.teacher_desk[0], "y": det.teacher_desk[1]} if det.teacher_desk else None,
        "options": cfg,
    }
    room["updatedAt"] = _now()
    return room


def _protected(room_path: Path) -> str | None:
    """Raison de ne pas écraser une salle existante, ou None."""
    if not room_path.exists():
        return None
    try:
        old = load_room(room_path)
    except ValueError as e:
        return f"fichier existant illisible ({e}) ; utiliser --force pour le remplacer"
    if old["status"] == "done":
        return "salle validée"
    if any(p["source"] == "manual" for p in old["points"]):
        return "points saisis à la main"
    return None


def _old_comment(room_path: Path) -> str:
    """Commentaire saisi dans l'application, à conserver quand la salle est refaite (--force, skip)."""
    try:
        return str(load_room(room_path).get("comment") or "") if room_path.exists() else ""
    except ValueError:
        return ""


def process_room(project: Path, name: str, cfg: dict, force: bool = False) -> Result:
    paths = project_paths(project, name)
    if not paths["image"].exists():
        return Result(name, "error", f"image introuvable : {paths['image']}")
    if not force and (why := _protected(paths["room"])):
        return Result(name, "kept", f"conservée ({why})")

    comment = _old_comment(paths["room"])
    with Image.open(paths["image"]) as im:
        img = to_rgb(im)
    if cfg.get("skip"):
        room = new_room(name, paths["image"].name, *img.size)
        room.update(note=str(cfg["skip"]), updatedAt=_now())
        if comment:
            room["comment"] = comment
        save_room(paths["room"], room)
        return Result(name, "skipped", f"ignorée ({cfg['skip']})")

    det = detect(np.array(img.convert("L")), Options.from_config(cfg))
    room = build_room(name, paths["image"].name, img.size, det, cfg)
    if comment:
        room["comment"] = comment
    save_room(paths["room"], room)
    if not room["points"]:
        return Result(name, "empty", det.note or "aucune place")
    write_csv(paths["csv"], room)
    paths["check"].parent.mkdir(parents=True, exist_ok=True)
    draw_check(img, room).save(paths["check"], quality=85)
    L, S = det.model
    return Result(name, "ok", f"{len(room['points'])} places, côté {det.start}"
                              f"{' (bureau détecté)' if det.teacher_desk else ''}, table {int(L)}x{int(S)}px")


def run(project: Path, names: list[str] | None, config: Path | None, force: bool = False) -> list[Result]:
    cfgs = load_config(config)
    results = []
    for name in names or list_rooms(project):
        try:
            results.append(process_room(project, name, cfgs.get(name, {}), force))
        except Exception as e:  # une salle en échec ne doit pas arrêter le lot
            results.append(Result(name, "error", f"{type(e).__name__}: {e}"))
    return results
