# room_seat_mapper

Outil **indépendant** (pas lié à eXamc) qui prépare les coordonnées des places d'une salle, en amont de
l'outil `room_plans` (génération des plans de salles pour les enseignants).

Entrée : l'image d'une salle (`<salle>.jpg`, `.png` ou `.webp`). Sortie : `<salle>.csv` avec `x,y,label` (pixels de l'image).

État : lot Python de détection (`room_seat_mapper/`) et application web de vérification/correction (`app/`).
Voir `NOTES.md` pour le contexte et `SPEC.md` pour la spécification.

## Démarrer (Linux)
```bash
./start.sh
```
Au premier lancement, le script installe tout (Python, puis Node si l'application doit être construite), copie les plans de
`prototype/map/` dans `data/images/`, lance la détection automatique, puis ouvre l'application dans le navigateur. Aux
lancements suivants il ne refait rien et démarre aussitôt. L'application charge directement `data/` (pas de fenêtre de choix
de dossier) et y enregistre automatiquement, avec n'importe quel navigateur. Ctrl+C dans le terminal l'arrête.
Prérequis : `python3` 3.11+ (avec `python3-venv`) et, pour construire l'application, Node 20.19+ (`nvm install` dans ce dossier).

## Démarrer avec PyCharm
1. Ouvrir le dossier `room_seat_mapper` comme projet.
2. Créer un interpréteur (venv) : *Settings → Project → Python Interpreter → Add Interpreter → Virtualenv*.
3. Installer les dépendances : `pip install -e . pytest`.
4. Lancer le lot (nouveau) : `python -m room_seat_mapper detect <projet> [salle ...]`
   (`<projet>/images/*.jpg` → `rooms/`, `coords/`, `check/`).
5. Lancer le prototype (ancien) : `python prototype/room_coords.py [salle ...]`
   (écrit `prototype/coords/<salle>.csv` et `prototype/check/<salle>.jpg`).

## Utiliser l'interface
Guide complet (outils, raccourcis, numérotation, amphis, enregistrement, recettes) : [`docs/UTILISATION.md`](docs/UTILISATION.md).

## Claude Code
Depuis le terminal de PyCharm, lancer `claude` à la racine du projet. `CLAUDE.md` donne le contexte.
