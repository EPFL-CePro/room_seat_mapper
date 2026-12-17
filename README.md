# room_seat_mapper

Outil **indépendant** (pas lié à eXamc) qui prépare les coordonnées des places d'une salle, en amont de
l'outil `room_plans` (génération des plans de salles pour les enseignants).

Entrée : l'image d'une salle (`<salle>.jpg`, `.png` ou `.webp`), ou directement son plan PDF (voir
[Convertir un plan PDF](#convertir-un-plan-pdf-pdf2room)). Sortie : `<salle>.csv` avec `x,y,label` (pixels de l'image).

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

## Convertir un plan PDF (`pdf2room`)
`scripts/pdf2room.py` part directement du plan PDF d'une salle et produit tout d'un coup : l'image recadrée, le fichier
de salle et le CSV. Il lit le dessin vectoriel du PDF (pas d'IA) ; les plans scannés (image dans le PDF) sont aussi pris
en charge.

```bash
uv run scripts/pdf2room.py ~/Téléchargements/INM_10.pdf      # une salle
uv run scripts/pdf2room.py ~/Téléchargements/plans/*.pdf     # tout un dossier
uv run scripts/pdf2room.py --help                            # toutes les options
```
À lancer depuis la racine du projet. `uv` installe tout seul les dépendances déclarées en tête du script (PyMuPDF,
Pillow, NumPy, SciPy, OpenCV), dans un environnement à part : celles du projet ne sont pas touchées. Le premier
lancement prend donc un peu plus de temps.

### Ce qui est écrit
Dans `data/` (à la racine du projet, ou le dossier donné par `--data DIR`), pour chaque PDF (`<ID>` = nom du PDF sans
`.pdf`) :

| Fichier | Contenu |
|---|---|
| `images/<ID>.webp` | le plan, recadré sur son cadre et son titre, fond blanc, 300 dpi (le panneau d'informations est retiré) |
| `rooms/<ID>.room.json` | le fichier de salle, au même format que les autres (`status: "todo"`, à vérifier) |
| `coords/<ID>.csv` | `x,y,label` |
| `numbered/<ID>_numbered.jpg` | le plan avec les numéros, pour contrôler d'un coup d'œil |

Une salle qui existe déjà dans `rooms/` n'est **pas** écrasée (elle peut contenir des corrections) : voir `--reuse`,
`--from` et `--force` ci-dessous.

### Options
| Option | Effet |
|---|---|
| `--data DIR` | autre dossier de données que `data/` |
| `--force` | salle existante : refaire la détection et remplacer le fichier |
| `--reuse` | salle existante : garder ses places telles quelles (ordre, nombre, réglages) et les reporter sur le nouveau plan |
| `--from FICHIER` | prendre les places dans `FICHIER` et les reporter sur ce plan (un seul PDF) : un plan numéroté exporté par l'application (`seat_maps-*.pdf`) ou un `.room.json` |
| `--front top\|bottom\|left\|right` | côté de l'avant de la salle (tableau, enseignant), si la détection se trompe |
| `--start top\|bottom\|left\|right` | commencer la numérotation par un autre côté que l'avant (`top`/`bottom` : rangée par rangée, `left`/`right` : colonne par colonne) |
| `--desc` | parcourir la première rangée (ou colonne) dans l'autre sens |
| `--every-other-row` | ne garder qu'une rangée sur deux à partir de l'avant (espacement d'examen) |

Les options s'appliquent à tous les PDF de la commande : pour des réglages différents, lancer une commande par groupe de
salles.

### Exemples
```bash
# Nouveau plan d'une salle déjà cartographiée : garder les places existantes
uv run scripts/pdf2room.py --reuse ~/Téléchargements/SG_1138.pdf

# Reprendre un plan numéroté exporté par l'application
uv run scripts/pdf2room.py ~/Téléchargements/SG_1138.pdf --from ~/Téléchargements/seat_maps-5.pdf

# Amphi : numéroter par colonnes depuis la gauche, une rangée sur deux
uv run scripts/pdf2room.py --force --start left --every-other-row ~/Téléchargements/CM_1_1.pdf

# L'avant de la salle est mal détecté
uv run scripts/pdf2room.py --force --front right ~/Téléchargements/INM_203.pdf
```

### Comment les places sont trouvées
Le script essaie, dans l'ordre :
1. **Tables étiquetées** (« 1200 x 600 x 740 ») : la taille la plus fréquente = tables d'étudiants, un point au centre
   de chaque table. Les autres tables étiquetées ne sont pas des places ; la plus proche des étudiants est le bureau de
   l'enseignant.
2. **Pupitres fixes d'amphi** dessinés sans étiquette (ex. CM_1_1).
3. **Tables dessinées comme de simples rectangles** (ex. MA_B1_11, PO_01) : les rectangles de même taille qui se
   répètent, avec rattrapage des tables coupées par un autre trait.
4. **Symboles de fauteuils** faits de nombreux petits traits (ex. ME_B3_31).

L'**avant de la salle** est déduit des chaises (les étudiants leur tournent le dos), sinon du bureau de l'enseignant,
sinon c'est le haut. La numérotation part de l'avant, en serpentin.

Chaque PDF donne une ligne de résumé, par exemple :
```
INM_10.pdf: 36 tables (1200x600) (matches the PDF), teacher desk found, front top (chairs), numbered rows from top, image 2136x2325
```
Quand le panneau du PDF donne un nombre de tables ou de pupitres, le script le compare au sien et affiche `WARNING` en
cas d'écart.

### Limites
- Amphis à **sièges individuels sur rangées courbes** (ex. SG_1138) : la détection ne reproduit pas une sélection
  d'examen. Utiliser `--reuse` ou `--from` pour reprendre les places existantes.
- Tables d'une **autre taille** que les autres (ex. les deux tables « L=120 » de PO_01) : pas détectées, à ajouter dans
  l'interface.
- Les **plans scannés** dépendent de la qualité de l'image.
- Toujours vérifier `numbered/<ID>_numbered.jpg` (ou la salle dans l'interface) avant de passer la salle en `done`.

## Utiliser l'interface
Guide complet (outils, raccourcis, numérotation, amphis, enregistrement, recettes) : [`docs/UTILISATION.md`](docs/UTILISATION.md).

## Déployer sur eXamc (`deploy.sh`)
Envoie `data/coords/*.csv` dans `csv/` et `data/images/*` dans `map/` du dossier des plans d'eXamc
(`/srv/examc/private_media/rooms_plans/`, rsync sur SSH en `root`). La cible est obligatoire.

```bash
./deploy.sh -n staging     # simulation : ce qui serait envoyé et supprimé, sans rien modifier
./deploy.sh staging        # examc-staging.epfl.ch
./deploy.sh prod           # examc.epfl.ch (demande confirmation ; -y pour l'éviter)
./deploy.sh dev            # dossier local $EXAMC_DEV_DIR (réglable dans .env, voir .env.example)
```

- **Sauvegarde** complète du dossier cible avant chaque envoi, dans `rooms_plans_backups/rooms_plans-<date>` à côté.
- `csv/` et `map/` reprennent exactement `data/` : les CSV et images absents en local sont **supprimés** (la liste est
  affichée avant). Les autres fichiers de ces dossiers ne sont pas touchés.
- Puis `chown -R examc:examc` (pas en `dev`).
- Refus si `data/coords/` ou `data/images/` est vide. `-p DIR` : autre dossier que `data/`.

## Claude Code
Depuis le terminal de PyCharm, lancer `claude` à la racine du projet. `CLAUDE.md` donne le contexte.