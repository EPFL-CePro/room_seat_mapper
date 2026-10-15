"""Ligne de commande : `python -m room_seat_mapper detect <projet> [salle ...]` ou `serve <projet>`."""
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
    s = sub.add_parser("serve", help="sert l'application et le dossier de projet (lecture/écriture) sur 127.0.0.1")
    s.add_argument("project", type=Path, help="dossier de projet (images/, rooms/, coords/, check/)")
    s.add_argument("--static", type=Path, default=Path(__file__).resolve().parent.parent / "app" / "dist",
                   help="application construite (défaut : app/dist)")
    s.add_argument("--port", type=int, default=8765)
    args = ap.parse_args(argv)

    if args.cmd == "serve":
        from .server import serve
        if not (args.static / "index.html").is_file():
            ap.error(f"{args.static}/index.html introuvable : construire l'application (cd app && npx vite build)")
        serve(args.project, args.static, args.port)
        return 0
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
