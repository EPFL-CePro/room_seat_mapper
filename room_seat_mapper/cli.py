"""Ligne de commande : `python -m room_seat_mapper detect <projet> [salle ...]`."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .batch import run


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="room_seat_mapper", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("detect", help="détecte les places et écrit rooms/, coords/, check/")
    d.add_argument("project", type=Path, help="dossier de projet contenant images/")
    d.add_argument("rooms", nargs="*", help="salles à traiter (défaut : toutes les images)")
    d.add_argument("--config", type=Path, help="fichier d'options par salle (défaut : <projet>/rooms.json)")
    d.add_argument("--force", action="store_true", help="écraser aussi les salles validées ou éditées à la main")
    args = ap.parse_args(argv)

    if not (args.project / "images").is_dir():
        ap.error(f"{args.project}/images introuvable")
    results = run(args.project, args.rooms or None, args.config or args.project / "rooms.json", args.force)
    for r in results:
        print(r)
    errors = sum(r.status == "error" for r in results)
    print(f"\n{len(results)} salles : " + ", ".join(
        f"{n} {s}" for s in ("ok", "skipped", "empty", "kept", "error") if (n := sum(r.status == s for r in results))))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
