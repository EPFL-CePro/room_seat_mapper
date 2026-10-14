"""Vérifie une archive d'export (CRC, JPEG) et affiche son contenu en JSON : {"files": [...], "rooms": {...}, "csv": {...}}."""
import json
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as z:
    bad = z.testzip()
    if bad:
        raise SystemExit(f"CRC invalide : {bad}")
    out = {"files": sorted(z.namelist()), "rooms": {}, "csv": {}, "jpeg_ok": True}
    for n in z.namelist():
        data = z.read(n)
        if n.startswith("rooms/"):
            out["rooms"][n.split("/")[1].removesuffix(".room.json")] = json.loads(data)
        elif n.startswith("coords/"):
            out["csv"][n.split("/")[1].removesuffix(".csv")] = data.decode()
        elif n.startswith("check/"):
            out["jpeg_ok"] &= data[:2] == b"\xff\xd8" and len(data) > 1000
print(json.dumps(out))
