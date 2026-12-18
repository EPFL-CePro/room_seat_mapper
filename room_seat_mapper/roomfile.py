"""Lecture, validation et écriture de `room.json`, et export CSV `x,y,label` (contrat room_plans).

Fonctions pures + petites E/S de fichiers. Le schéma est décrit dans SPEC.md §3. L'implémentation
TypeScript (app/src/model) valide et exporte de la même façon (vecteurs : tests/vectors/csv.json).
"""
from __future__ import annotations

import json
import math
import os
import tempfile
from pathlib import Path

SCHEMA_VERSION = 1
STATUSES = ("todo", "done")
# Anciens statuts (fichiers créés avant la simplification) : « validated » devient « done », tous les autres « todo ».
LEGACY_STATUSES = {"auto": "todo", "review": "todo", "manual": "todo", "skipped": "todo", "validated": "done"}
SOURCES = ("auto", "manual")
NUMBERING_MODES = ("snake", "click-order", "manual")
STARTS = ("right", "left", "top", "bottom", "inner", "outer")
AXES = ("columns", "rows")
ROW_KINDS = ("straight", "radial")
DIRECTIONS = ("asc", "desc")
SEAT_KINDS = ("table", "bench")
ZONE_KINDS = ("include", "exclude")


class RoomFileError(ValueError):
    """Fichier de salle invalide ; `errors` liste tous les problèmes trouvés."""

    def __init__(self, errors: list[str]):
        self.errors = errors
        super().__init__("; ".join(errors))


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _is_xy(v) -> bool:
    return isinstance(v, (list, tuple)) and len(v) == 2 and all(_is_num(c) for c in v)


def new_room(room_id: str, image_file: str, width: int, height: int) -> dict:
    return {
        "version": SCHEMA_VERSION,
        "id": room_id,
        "image": {"file": image_file, "width": width, "height": height},
        "status": "todo",
        "note": "",
        "seatModel": {"kind": "table", "stride": 1},
        "points": [],
        "numbering": {"mode": "snake", "start": "right", "axis": "columns", "direction": "asc",
                      "rows": "straight", "center": None},
        "zones": [],
    }


def validate_room(data) -> list[str]:
    """Liste des problèmes (vide si le fichier est valide). Ne modifie pas `data`."""
    if not isinstance(data, dict):
        return ["la racine doit être un objet"]
    version = data.get("version")
    if version != SCHEMA_VERSION:
        return [f"version {version!r} non gérée (attendu {SCHEMA_VERSION})"]
    err: list[str] = []
    if not isinstance(data.get("id"), str) or not data["id"]:
        err.append("id : chaîne non vide requise")
    img = data.get("image")
    w = h = None
    if not isinstance(img, dict):
        err.append("image : objet requis")
    else:
        if not isinstance(img.get("file"), str) or not img["file"]:
            err.append("image.file : chaîne non vide requise")
        w, h = img.get("width"), img.get("height")
        if not (_is_int(w) and w > 0 and _is_int(h) and h > 0):
            err.append("image.width/height : entiers > 0 requis")
            w = h = None
    if data.get("status") not in STATUSES and data.get("status") not in LEGACY_STATUSES:
        err.append(f"status : {data.get('status')!r} inconnu")
    if "note" in data and not isinstance(data["note"], str):
        err.append("note : chaîne requise")
    if "comment" in data and not isinstance(data["comment"], str):
        err.append("comment : chaîne requise")

    sm = data.get("seatModel")
    if not isinstance(sm, dict) or sm.get("kind") not in SEAT_KINDS:
        err.append("seatModel.kind : table ou bench")
    elif not (_is_int(sm.get("stride")) and sm["stride"] >= 1):
        err.append("seatModel.stride : entier >= 1")

    num = data.get("numbering")
    if not isinstance(num, dict):
        err.append("numbering : objet requis")
    else:
        for field, allowed in (("mode", NUMBERING_MODES), ("start", STARTS), ("axis", AXES),
                               ("direction", DIRECTIONS), ("rows", ROW_KINDS)):
            if num.get(field) not in allowed:
                err.append(f"numbering.{field} : {num.get(field)!r} inconnu")
        center = num.get("center")
        if center is not None and not _is_xy(center):
            err.append("numbering.center : null ou [x, y]")
        if num.get("rows") == "radial":
            if center is None:
                err.append("numbering.center : requis pour des rangées courbes")
            if num.get("start") not in ("inner", "outer"):
                err.append("numbering.start : inner/outer pour des rangées courbes")
        elif num.get("rows") == "straight" and num.get("start") in ("inner", "outer"):
            err.append("numbering.start : right/left/top/bottom pour des rangées droites")

    pts = data.get("points")
    if not isinstance(pts, list):
        err.append("points : liste requise")
    else:
        seen_ids: set = set()
        seen_labels: set = set()
        for k, p in enumerate(pts):
            tag = f"points[{k}]"
            if not isinstance(p, dict):
                err.append(f"{tag} : objet requis")
                continue
            if not isinstance(p.get("id"), str) or not p["id"]:
                err.append(f"{tag}.id : chaîne non vide requise")
            elif p["id"] in seen_ids:
                err.append(f"{tag}.id : {p['id']!r} en double")
            else:
                seen_ids.add(p["id"])
            for c, lim in (("x", w), ("y", h)):
                v = p.get(c)
                if not _is_num(v):
                    err.append(f"{tag}.{c} : nombre requis")
                elif lim is not None and not (0 <= v <= lim):
                    err.append(f"{tag}.{c} : {v} hors de l'image (0..{lim})")
            lab = p.get("label")
            if not (_is_int(lab) and lab >= 1):
                err.append(f"{tag}.label : entier >= 1 requis")
            elif lab in seen_labels:
                err.append(f"{tag}.label : {lab} en double")
            else:
                seen_labels.add(lab)
            if p.get("source") not in SOURCES:
                err.append(f"{tag}.source : {p.get('source')!r} inconnu")

    zones = data.get("zones", [])
    if not isinstance(zones, list):
        err.append("zones : liste requise")
    else:
        for k, z in enumerate(zones):
            if not (isinstance(z, dict) and z.get("kind") in ZONE_KINDS and isinstance(z.get("polygon"), list)
                    and len(z["polygon"]) >= 3 and all(_is_xy(p) for p in z["polygon"])):
                err.append(f"zones[{k}] : {{kind: include|exclude, polygon: >= 3 points}} requis")
    return err


def check_room(data) -> dict:
    errors = validate_room(data)
    if errors:
        raise RoomFileError(errors)
    legacy = LEGACY_STATUSES.get(data["status"])
    return {**data, "status": legacy} if legacy else data


def load_room(path: str | os.PathLike) -> dict:
    with open(path, encoding="utf-8") as fh:
        try:
            data = json.load(fh)
        except json.JSONDecodeError as e:
            raise RoomFileError([f"JSON illisible : {e}"]) from e
    return check_room(data)


def save_room(path: str | os.PathLike, data: dict) -> None:
    """Valide puis écrit de façon atomique (fichier temporaire + remplacement)."""
    data = check_room(data)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def js_round(v: float) -> int:
    """Arrondi « demi vers le haut » identique à Math.round (Python round() arrondit au pair)."""
    return math.floor(v + 0.5)


def room_to_csv(data: dict) -> str:
    """CSV `x,y,label` : x,y entiers (pixels image), labels exactement 1..N, trié par label."""
    check_room(data)
    pts = sorted(data["points"], key=lambda p: p["label"])
    labels = [p["label"] for p in pts]
    if labels != list(range(1, len(pts) + 1)):
        raise RoomFileError(["export impossible : les labels doivent être 1..N sans trou ni doublon"])
    return "x,y,label\n" + "".join(f"{js_round(p['x'])},{js_round(p['y'])},{p['label']}\n" for p in pts)


def write_csv(path: str | os.PathLike, data: dict) -> None:
    text = room_to_csv(data)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="")
