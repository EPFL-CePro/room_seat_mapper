# SPEC — room_seat_mapper (application)

Spécification technique de l'application. Contexte : `NOTES.md`. Le prototype `prototype/room_coords.py`
sert de référence pour la détection, pas de base de code à étendre.

## 1. Objectif et périmètre
Produire, pour chaque salle, un CSV `x,y,label` (pixels de l'image, origine en haut à gauche) à partir
de l'image du plan, en combinant : pré-détection automatique (Python, hors-ligne) puis **vérification et
correction manuelle rapide** dans une page web.

Décisions prises :
- Frontend seul en TypeScript (Vite, canvas 2D), **sans serveur applicatif**.
- Détection automatique en **Python, en lot, hors-ligne** ; elle écrit les `room.json` initiaux.
- Navigateurs : **Chromium et Firefox** → l'accès direct aux fichiers (File System Access) est un
  confort optionnel ; le chemin de référence est l'import/export de fichiers.
- **Seule la salle principale est traitée** : tout ce qui est hors de ses murs (salles voisines, sièges
  d'autres salles) est exclu. Un contour de salle est donc une notion de la v1 (§3, `roomArea`).
- Hors périmètre v1 : détection dans le navigateur, apprentissage par l'exemple, séparations mobiles
  à l'intérieur d'une salle (cas particulier, à étudier plus tard).

Principe de conception : la détection pré-remplit, l'humain tranche. Les options par salle du prototype
(`split`, `crop`, `thin`, `fill`, `merge`, `desk`, `start`, `skip`) ne sont pas reprises comme réglages
utilisateur : elles deviennent des gestes directs (zones en v2) ou des paramètres internes du lot Python.

## 2. Format de sortie (contrat avec room_plans)
`<salle>.csv`, en-tête `x,y,label`, x et y **entiers** (arrondi demi vers le haut, comme `Math.round`, pas l'arrondi au pair de Python) en pixels de `<salle>.jpg` (taille d'origine, jamais
celle de l'affichage), labels **entiers uniques, consécutifs à partir de 1**, une ligne par place, triées
par label. Vérifié sur `AAC_014` et `CE_1_1` (réf. dans `TESTING/room_plans/salles`). À confirmer : la
sémantique du point : **centre de la place** — centre de la table (table individuelle) ou, pour une table fixe
longue (amphis comme `CE_1_1`), centre de la place le long de cette table. Confirmé pour les tables ; à préciser pour
les amphis (§12).

## 3. Modèle de données : `room.json`
Source de vérité d'une salle. Un fichier par salle dans `rooms/` (§8).

```jsonc
{
  "version": 1,
  "id": "AAC_014",
  "image": { "file": "AAC_014.jpg", "width": 2202, "height": 2373 },
  "status": "auto",                 // todo | auto | review | validated | manual | skipped
  "note": "",                       // texte libre (ex. raison d'un skip)
  "roomArea": [[120,90],[2050,90],[2050,2200],[120,2200]],   // contour de la salle principale (polygone, px image) ; null = image entière
  "seatModel": { "kind": "table", "stride": 1 },              // table (1 point par table) | bench (places le long d'une table fixe) ; stride = 1 place sur N retenue, en partant de la 1re place de chaque table (amphis `CE_1_1` : 2)
  "points": [
    { "id": "p1", "x": 1466, "y": 797, "label": 1, "source": "auto" }   // source: auto | manual
  ],
  "numbering": {
    "mode": "snake",                // snake | click-order | manual
    "start": "right",               // rangées droites : right | left | top | bottom ; courbes : inner | outer
    "direction": "asc",             // sens de la 1re rangée sur la coordonnée interne (asc | desc), puis alternance
    "axis": "columns",              // snake : columns | rows (déduit de start, stocké pour lisibilité)
    "rows": "straight",             // straight (lignes droites) | radial (rangées courbes autour de `center`)
    "center": null                  // [x, y] du centre des rangées courbes (radial uniquement)
  },
  "detection": {                    // renseigné par le lot Python, pour information et relance
    "tool": "room_coords", "model": { "long": 120, "short": 64 }, "teacherDesk": { "x": 0, "y": 0 }
  },
  "updatedAt": "2026-10-14T00:00:00Z"
}
```

Règles :
- `x`, `y` sont stockés en nombres (flottants autorisés) ; arrondis à l'entier **à l'export uniquement**.
- `id` interne stable (ne change pas à la renumérotation) ; `label` est dérivé ou saisi selon `numbering.mode`.
- `source: "manual"` protège un point lors d'une relance de détection (v2).
- Le schéma est validé à la lecture (types, labels uniques, points dans l'image) ; une version inconnue
  est refusée avec un message clair, jamais réécrite silencieusement.

## 4. Lot Python (`room_seat_mapper/`)
Paquet installable (`pyproject.toml` existant) remplaçant le script du prototype.

- `room_seat_mapper/detect.py` : détection par zones blanches fermées de la taille modale des tables
  (reprend `blobs`, `modal_desk`, filtres, `fill_grid`, bureau enseignant) ; **pure**, sans I/O :
  `detect(gray: ndarray, options) -> Detection(points_sans_label, model, teacher_desk)`.
- `room_seat_mapper/numbering.py` : numérotation en serpentin (`snake(points, start, tol) -> labels`),
  **même algorithme que le TypeScript** (voir §6) ; sert de référence croisée.
- `room_seat_mapper/roomfile.py` : lecture/écriture/validation de `room.json` et export CSV.
- `room_seat_mapper/cli.py` : `python -m room_seat_mapper detect <projet> [salle ...]` ; lit `images/`, écrit/maj
  `rooms/<salle>.room.json`, `coords/<salle>.csv` et `check/<salle>.jpg` (statut `auto`, ou `skipped` avec note), sans jamais écraser un statut `validated`
  ni des points `manual` sans `--force`. Les overrides du prototype vivent dans un fichier de lot
  (`rooms.json`), pas dans le modèle de l'application.
- Le dossier `prototype/` reste intact (images sources en lecture seule).

## 5. Application web
### 5.1 Pile et structure
TypeScript strict, Vite, aucun framework UI imposé (DOM + canvas ; une petite lib de réactivité est
acceptable). Tests : Vitest. Dossier `app/` :

```
app/src/
  model/     types room.json, validation, export CSV           (pur, testé)
  geometry/  transformations vue<->image, hit-testing           (pur, testé)
  numbering/ snake, click-order, renumérotation                 (pur, testé)
  history/   pile annuler/rétablir par commandes                (pur, testé)
  storage/   adaptateurs fichiers : FSA (Chromium) / import-export (Firefox)
  ui/        liste des salles, visionneuse canvas, barre d'outils, panneau d'infos
```
La logique métier (model, geometry, numbering, history) n'importe rien du DOM.

### 5.2 Écrans
1. **Liste des salles** : tableau (nom, statut, nb de places, note), filtre par statut, recherche,
   « Ouvrir ». Charge un dossier (FSA) ou un lot de fichiers (`.jpg` + `.room.json`) ; une image sans
   `room.json` apparaît en `todo`.
2. **Éditeur de salle** : canvas plein cadre, barre d'outils, panneau latéral (statut, nb de places,
   numérotation, note), boutons **Valider** / **À corriger**, navigation salle précédente/suivante.
3. **Export** : CSV de la salle courante ; export groupé (zip) des salles validées.

### 5.3 Visionneuse canvas
- Zoom molette/pincement centré sur le curseur, déplacement par glisser (outil Main ou barre d'espace).
- Rendu en deux couches : image (bitmap, mise en cache) et surcouche vectorielle (points, numéros,
  sélection) ; taille des pastilles constante à l'écran quelle que soit l'échelle.
- Grandes images (jusqu'à ~3500×1500 px, ~47 Mo pour 96 plans) : `createImageBitmap`, pas de
  redécodage à chaque trame.
- Toute coordonnée stockée est en pixels image ; la conversion écran↔image passe par un unique
  module `geometry`.

### 5.4 Outils d'édition (v1)
| Outil | Gestes |
|---|---|
| Sélection | clic = sélectionner ; glisser = déplacer ; rectangle = multi-sélection ; Suppr = supprimer |
| Ajouter | clic = ajouter un point (label = prochain libre en `click-order`, sinon recalculé) |
| Ligne de départ | tracer départ→arrivée sur la 1re rangée : fixe `numbering.start`/axe, applique le serpentin |
| Cliquer dans l'ordre | chaque clic crée/renumérote un point à la suite ; Échap termine |
| Renuméroter | applique la règle courante ; point isolé : « mettre ce n° » avec décalage des suivants |

Annuler/rétablir (Ctrl+Z / Ctrl+Maj+Z) couvre toutes les modifications de points et de numérotation.
Une modification de la liste de points passe par une **commande** réversible (ajout, suppression,
déplacement groupé, renumérotation) ; la sauvegarde est déclenchée après stabilisation (debounce) et à
la fermeture de l'éditeur.

### 5.5 Statuts
`todo → auto → review → validated`, plus `manual` (aucune détection, saisie à la main) et `skipped`.
Toute modification d'un point d'une salle `validated` la repasse en `review`. Statut modifiable à la main.

## 6. Numérotation
Une **rangée** est un ensemble de places alignées (droite ou arc). La numérotation parcourt une rangée **sans
s'interrompre aux allées** : les blocs séparés par une voie d'accès appartiennent à la même rangée et la
numérotation continue de l'un à l'autre (cas `CE_1_1` : 3 + 5 + 3 places numérotées 1..11 d'un trait).
`snake(points, start, rows, center, tol)` (identique en Python et en TS, mêmes cas de test) :
1. **Rangées droites** : `start` ∈ {right, left} → colonnes (clé = x, tri interne par y) ; {top, bottom} →
   rangées (clé = y, tri interne par x). Regroupement par clustering 1D de la clé avec tolérance `tol`
   (par défaut 0,35 × petite dimension du modèle, repli : 0,35 × pas médian). Les allées ne coupent pas
   le regroupement : seule la clé compte, pas l'écart le long de la rangée.
2. **Rangées courbes** (`rows: "radial"`) : clé = distance au `center` (clustering 1D avec `tol` ci-dessus) ;
   tri interne par angle autour du `center`. Le centre est cliqué par l'utilisateur ou estimé par
   ajustement de cercle sur les points d'une rangée.
3. Rangées ordonnées depuis le côté `start` (right/bottom : clé décroissante ; radial : de la plus proche
   ou de la plus éloignée du centre selon `start`).
4. Serpentin : 1re rangée dans le sens `direction` (asc = x ou y croissant, ou angle croissant), 2e en sens inverse, etc.
   Vérifié sur les références : `AAC_014` = start right, asc ; `CE_1_1` (2025) = start bottom, desc.
5. Labels 1..N consécutifs ; ordre stable (égalités départagées par `id`).
La **ligne de départ** tracée par l'utilisateur sur la 1re rangée fixe `start` et le sens de cette rangée.
Le « une place sur deux » des tables fixes relève de `seatModel.stride` (§3) : il s'applique **par table**, en partant de sa première place (n=9 → 1,3,5,7,9 ; n=5 → 1,3,5), et filtre les sièges **avant**
numérotation et n'est pas une règle de numérotation.

## 7. Détection dans le temps (v2)
Relance : le lot ne touche pas aux `source: "manual"`, retire/remplace les `auto` situés hors zones
exclues, ajoute ceux qui ne chevauchent aucun point conservé (distance < ½ petite dimension du modèle),
puis renumérote selon `numbering`. Zones d'inclusion/exclusion supplémentaires (en plus de `roomArea`) :
`zones: [{ kind: include|exclude, polygon: [[x,y],…] }]`, schéma réservé dès la v1 (`zones: []`).
Les séparations mobiles à l'intérieur d'une salle sont un cas particulier, hors v1.

## 8. Dossiers, stockage et import/export
Un projet = un dossier de travail avec **trois dossiers obligatoires** (un fichier par salle, même nom) :
```
images/   <salle>.jpg        images de base, jamais modifiées
check/    <salle>.jpg        images de contrôle : points et numéros dessinés sur l'image de base
coords/   <salle>.csv        coordonnées x,y,label (contrat room_plans)
rooms/    <salle>.room.json  état de travail de l'application (§3) — quatrième dossier, interne
```
`check/` et `coords/` sont **toujours régénérés ensemble** à partir du `room.json` (par le lot Python
comme par l'application, qui rend le canvas en JPEG), pour qu'ils ne divergent jamais. `rooms/` est séparé
pour que `coords/` ne contienne **que des CSV** (exigence confirmée).

- Interface `Storage` : `listRooms()`, `readImage(room)`, `readRoom(room)`, `writeRoom(room, data)`,
  `writeOutputs(room, csv, checkJpeg)`.
- **Chromium** : `showDirectoryPicker` → lecture/écriture directes dans l'arborescence ci-dessus.
- **Firefox** (et repli) : sélection du dossier ou de fichiers en entrée ; sorties par téléchargement
  (zip reproduisant `check/`, `coords/`, `rooms/`). État intermédiaire en IndexedDB ; indicateur
  « modifications non exportées » toujours visible.
- Aucune donnée n'est envoyée sur un réseau.

## 9. Qualité et tests
- Python : pytest sur `numbering`, `roomfile` (validation, CSV) et `detect` (jeux synthétiques + 2 salles
  de référence `AAC_014`, `CE_1_1` : nombre de points et labels comparés aux CSV de `room_plans`).
- TS : Vitest sur `model`, `geometry`, `numbering`, `history` ; **tests croisés** : mêmes vecteurs JSON
  consommés par pytest et Vitest pour garantir la même numérotation.
- Contrôle visuel obligatoire avant de conclure sur une détection (leçon du prototype) : l'éditeur affiche
  les points sur l'image, un nombre plausible ne suffit pas.
- Accessibilité de base : raccourcis clavier documentés, contraste des pastilles, focus visible.

## 10. Jalons
1. **J0 — Fondations** : schéma `room.json` + validation (Python et TS), export CSV, vecteurs de test
   partagés, `numbering.snake` dans les deux langages.
   *État : **fait et testé** des deux côtés — Python (`roomfile.py`, `numbering.py`) et TS (`app/src/model/room.ts`,
   `app/src/numbering/snake.ts`), mêmes vecteurs `tests/vectors/` et mêmes références `tests/data/`.*
2. **J1 — Lot Python** : `detect` + CLI générant les `room.json` des 65 salles traitables ; comparaison
   avec les CSV du prototype et des deux références.
   *État : **fait**. `detect.py`, `batch.py`, `render.py`, `cli.py` ; sur les 96 images : 65 salles traitées, 31 ignorées,
   CSV identiques à ceux du prototype (à 1 px près). Amphis à sièges/incurvés non détectés (J5).*
   *Amélioration (revue des 65 images de contrôle) : le recollage de fragments est activé par défaut (une table coupée en deux
   par un trait vertical/horizontal est retrouvée, fragments restreints aux rectangles blancs francs proches de la grille) et
   `room_seat_mapper/grid.py` ajoute une **complétion de grille** : les nœuds manquants du réseau colonnes × rangées sont
   proposés et conservés seulement si un contour de table est dessiné (4 côtés sombres, intérieur blanc) ; une colonne ou
   rangée de plus n'est acceptée qu'avec ≥ 3 tables. Résultat : 20 salles modifiées, ≈ 93 tables retrouvées (BS_160/170/260/270, SG_0211, CO_020/021/023,
   CM_1106, GR_A3_32, CE_1515_bas…) et ≈ 63 fausses places retirées (MA_A1_10, GC_A3_31, BS_260, GR_A3_32, CH_B3_30, CM_1113). Les réglages par salle (`split`, `desk`, `start`…) vivent dans
   `room_seat_mapper/rooms.json`, utilisé quand le projet n'a pas son propre `rooms.json`. Non traité : tables de taille
   différente de la majorité (INF_119, INM_200), certains sièges cachés (PO_01), côté de départ quand le bureau de l'enseignant
   n'est pas détecté.*
3. **J2 — Visionneuse** : liste des salles, chargement dossier/fichiers, canvas zoom/pan, affichage des points.
   *État : **fait** (lecture seule). `app/` : `npm run dev` / `build` / `test` / `e2e` (navigateur réel, `E2E_PROJECT`, `E2E_CHROME`).
   Chargement par `<input webkitdirectory>` ou fichiers (Chromium et Firefox) ; l'accès direct File System Access vient avec l'écriture (J3).*
4. **J3 — Édition** : outils sélection/ajout/suppression, contour de la salle (`roomArea`), annuler/rétablir,
   renumérotation, statuts, écriture de `coords/` + `check/`.
   *État : **fait**. Sélection (clic, Maj+clic, encadrement), déplacement, ajout, suppression (labels recompactés 1..N),
   contour éditable (coins, ajout/retrait), annuler/rétablir (instantanés immuables ; un glisser = une entrée), renumérotation
   (départ + sens), statuts (modifier une salle validée → « à vérifier »), places hors contour. Écriture : directe
   (`rooms/`, `coords/`, `check/` ensemble ; enregistrement automatique 1,5 s et au changement de salle) sur Chromium ;
   zip des salles modifiées sur Firefox. Écarts avec le plan initial : historique par instantanés plutôt que par commandes ;
   la reprise du travail non exporté via IndexedDB (§8) n'est pas faite (avertissement à la fermeture à la place).
   Tests : Vitest (modèle, historique, hit-testing, stockage, zip) + e2e navigateur (édition, zip, enregistrement direct via OPFS).*
5. **J4 — Numérotation guidée** : ligne de départ, mode cliquer dans l'ordre.
   *État : **fait**. Ligne de départ (L) : une flèche sur la 1re rangée fixe le côté (haut/bas si elle est plutôt horizontale,
   gauche/droite si elle est plutôt verticale ; moitié des places où elle passe) et le sens (celui de la flèche), puis le
   serpentin est appliqué (`startFromLine`). Cliquer dans l'ordre (O) : clic sur une place = numéro suivant, clic dans le vide =
   nouvelle place à la suite ; Entrée ou changement d'outil/de salle valide, Retour arrière annule le dernier clic, Échap abandonne ;
   les places non cliquées suivent dans leur ordre (`applyClickOrder`, mode `click-order`). Rangées courbes : J5.*
6. **J5 — Amphis** : modèle de siège + `stride`, rangées courbes (`radial`), continuité à travers les allées.
   *État : **fait, en saisie assistée** (pas de détection automatique des sièges). Outil Banc (B) : on trace du centre du 1er au
   centre du dernier siège (nombre de sièges dessinés + « une place sur N » réglables) ; les places retenues sont posées en
   partant du 1er siège (`benchPositions`, `addBench`), `seatModel = {kind: "bench", stride}`. Rangées courbes : choix « courbes »,
   centre cliqué ou estimé par ajustement de cercle sur ≥ 3 places sélectionnées (`fitCircle`, `setRadial`), départ côté centre/
   extérieur, sens horaire/antihoraire, ligne de départ également valable en courbe ; les rangées traversent les allées.
   Non fait : détection automatique des sièges (v2, « apprendre par l'exemple »), export groupé de toutes les salles.*
7. **v2** : zones supplémentaires, apprendre par l'exemple, relance en conservant le travail manuel,
   séparations mobiles.

## 11. Arborescence cible
```
room_seat_mapper/      paquet Python (detect, numbering, roomfile, cli)
app/                   frontend TypeScript (Vite, Vitest)
tests/                 pytest + vecteurs partagés (tests/vectors/*.json)
prototype/             référence historique, inchangée
data/                  (ignoré par git) projet de travail : images/ check/ coords/ rooms/
```

## 12. Décisions et questions ouvertes
Décidé : le point est le centre de la place ; tables fixes longues = une place sur deux en partant de la 1re
de chaque table (9 places → 1,3,5,7,9 ; 5 places → 1,3,5) ; amphis = `seatModel.stride` ; numérotation par rangées
(droites ou courbes) qui continue à travers les allées ; seule la salle principale est traitée ; trois dossiers
`images/` `check/` `coords/` (+ `rooms/` interne).

Décidé (suite) : `coords/` ne contient que des CSV ; `rooms/` garde les `room.json` ; le contour de la salle est proposé
automatiquement (rectangle englobant) puis ajustable dans l'éditeur ; séparations mobiles = plus tard, sur un exemple réel.

Ouvert : parité des chaises (8 chaises → 1,3,5,7 ?), à confirmer.
