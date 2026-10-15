# room_seat_mapper — notes de départ

## But
Étape **en amont** de l'outil existant `room_plans` (qui permet aux enseignants de générer des plans
de salles à partir d'une image + des coordonnées de places). `room_seat_mapper` produit ces
coordonnées : détection automatique, vérification visuelle, correction manuelle.

Projet **indépendant d'eXamc** (ne rien mettre dans le dépôt eXamc).

## Format de sortie (compatible room_plans)
- `coords/<salle>.csv` : `x,y,label` ; x,y en **pixels de l'image** `<salle>.jpg` ; label = n° de place.
- Une place = centre d'une table (tables) ou d'un siège (amphis). À confirmer : lecture exacte par `room_plans`.

## Règles de numérotation décidées
- Commencer du côté du **bureau de l'enseignant** (souvent centré sur un côté) ; sinon d'un côté, à corriger ensuite.
- Serpentin par colonne/rangée (ex. AAC_014 : colonne droite de haut en bas, suivante de bas en haut…).
- Amphis à sièges (ex. CE_1_1 de l'utilisateur) : un siège sur deux (3+5+3 par rangée) ; règle à confirmer par salle.

## État du prototype (`prototype/`)
- `room_coords.py` : détection par zones blanches fermées de la taille modale des tables (scipy/PIL),
  options par salle dans `rooms.json` : `split` (isoler la salle quand le plan montre les voisines),
  `crop`, `desk` ([L,S] px), `thin` (efface les traits de 1 px), `fill` (comble les trous d'une grille),
  `merge` (recolle les tables coupées ; **désactivé par défaut**, jugé source de problèmes), `start`, `skip`.
- `map/` : 96 images ; `coords/` + `check/` : 65 salles traitées ; 31 ignorées (amphis à sièges,
  amphis incurvés/diagonaux, STCC 807 places, cas particuliers). Voir `prototype/STATUS.md`.
- Limites connues : salles voisines incluses, tables cachées par des traits épais, faux positifs
  (marches d'escalier), numérotation du côté enseignant parfois mal détectée.

## Application visée (à construire)
Architecture à décider (frontend TypeScript, sans Flask) ; page web avec canvas (zoom/pan), pas dans eXamc.
1. Liste des salles avec statut (auto / à vérifier / validé / manuel), génération unitaire ou en lot.
2. Visionneuse des images de contrôle (points + numéros), boutons OK / à corriger.
3. Correction manuelle : ajouter, déplacer, supprimer des points ; annuler/rétablir ; renuméroter.
4. Zone d'inclusion/exclusion (rectangle/polygone) ; ligne de départ→arrivée tracée sur la 1re rangée
   pour fixer le sens de numérotation (puis serpentin) ; mode « cliquer dans l'ordre ».
5. « Apprendre par l'exemple » : cliquer une table/un siège pour définir le modèle, détecter les semblables,
   option « un siège sur deux ».
6. Re-lancer la détection en conservant les points validés à la main.
Source de vérité par salle : un `room.json` (image, zones, modèle, règle de numérotation, points, statut) ;
le CSV est l'export.

## État (14 oct. 2026)
Jalons J0 à J5 faits (voir `SPEC.md` §10) : lot Python de détection, visionneuse, édition, numérotation guidée, amphis.
Guide d'utilisation : `docs/UTILISATION.md`. Prochains tests : utilisation réelle sur les salles ; les défauts connus du lot
sont listés dans `SPEC.md` (J1, « Non traité »).

## Installation et démarrage en une commande (fait, 15 oct. 2026)
`./start.sh` (Linux uniquement) : vérifie Python/Node (messages d'aide si absent), crée `.venv`, copie `prototype/map/*.jpg` dans
`data/images/` si vide (copie, pas de lien), lance la détection si `data/rooms/` est vide, construit `app/dist` si absent ou plus
ancien que les sources (Node n'est alors pas nécessaire s'il est déjà construit), sert `app/dist` **et `data/` en lecture/écriture** avec
`python -m room_seat_mapper serve` (`room_seat_mapper/server.py`, sans dépendance ; l'app charge `data/` toute seule, sans fenêtre
de dossier : la fenêtre de fichiers du portail KDE de la machine de développement restait vide dans Firefox et Chrome)
sur 127.0.0.1 (port 8765 ou suivant libre) et ouvre le navigateur. Testé sur une copie propre du dépôt (premier lancement,
relance, Node absent). À décider si un zip de distribution embarque `app/dist` (alors plus besoin de Node) et les 96 plans (47 Mo).

## Amphis à sièges : décision (15 oct. 2026)
Règle des examens (confirmée sur trois plans annotés) : **un siège sur deux** et **un banc/arc sur deux**, serpentin, une rangée
continue à travers les allées.
- **Rangées droites (type CE_1_1)** : automatisable. `prototype/seat_match.py <salle> --seed X,Y --size W,H --fill-first` :
  modèle d'un siège (corrélation normalisée), pas de 2 sur les sièges et sur les bancs. CE_1_1 : 200 sièges trouvés (= plan),
  rangées 2 à 6 identiques à l'exemple. Reste à la main : rangée de l'avant (fauteuils) et dernière rangée (obstacles).
- **Arcs (type CE_1_6) et diagonales (type CO_02)** : `prototype/seat_arcs.py` (modèle tourné) retrouve bien les tables et les
  arcs (centre ≈ 1808,2098 pour CE_1_6), mais le choix des arcs gardés (arcs fragmentés par les allées, arcs courts) reste trop
  spécifique. **Décision : ces salles restent en saisie manuelle** (« à faire »). Prototype conservé, non branché.
- Plans de référence : `TESTING/room_plans/*_export.jpg` (version 2019, 505 px de large) ; les CSV de `prototype/examples/` ne se
  superposent pas aux plans 2025 (autre version du plan) : ne servent que de modèle de règle.
- Correction à noter pour CO_02 : le « X » du plan annoté est une place (rangée 1 = 9 places, 56 au total).

## Interface allégée (15 oct. 2026)
Retirés de l'application : contour de salle, 6 statuts (→ « à faire » / « fait »), outil Banc, rangées courbes (outil « centre »),
panneaux de droite « infos », « numérotation » et « bancs ». Restent : sélection, ajout, déplacement, annuler/rétablir, ligne de
départ (renumérote en serpentin), cliquer dans l'ordre, bouton ✋ (déplacer la vue), Valider / À corriger. Le format `room.json`
et `snake.ts` gardent le support des rangées courbes (anciens fichiers) ; il n'y a plus d'interface pour les créer.
