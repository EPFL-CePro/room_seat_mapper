"""Image de contrôle : points et numéros dessinés sur l'image de base."""
from __future__ import annotations

from PIL import Image, ImageDraw, ImageFont

_FONTS = ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "DejaVuSans-Bold.ttf")


def _font(size: int):
    for path in _FONTS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def draw_check(img: Image.Image, room: dict) -> Image.Image:
    """Renvoie une copie RGB de `img` avec le contour de la salle (bleu) et les places numérotées (rouge)."""
    out = img.convert("RGB")
    d = ImageDraw.Draw(out)
    fs = max(13, int(min(out.size) * 0.011))
    font = _font(fs)
    area = room.get("roomArea")
    if area:
        d.line([tuple(p) for p in area] + [tuple(area[0])], fill=(30, 90, 220), width=max(2, fs // 6))
    for p in room["points"]:
        r = int(fs * (0.95 if p["label"] >= 100 else 0.8))
        x, y = round(p["x"]), round(p["y"])
        d.ellipse((x - r, y - r, x + r, y + r), fill="red", outline="white")
        d.text((x, y), str(p["label"]), fill="white", font=font, anchor="mm")
    return out
