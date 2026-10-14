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

## À faire (prioritaire) — installation et démarrage en une commande
Pouvoir **cloner le dépôt ou récupérer un zip**, puis tout installer et lancer l'application avec **un seul script**, sans
connaissances techniques (équipe d'enseignants/collègues).
- Un script de démarrage unique (ex. `start.sh`, et un équivalent Windows si besoin) qui : vérifie les prérequis et dit quoi
  installer s'il manque quelque chose ; crée l'environnement Python et installe les dépendances (`uv` ou `venv`) ; installe
  Node et les dépendances de `app/` (`nvm`/`.nvmrc`, `npm install`) ; prépare un dossier de travail `data/` ; lance la
  détection si `data/rooms/` est vide ; démarre le serveur et ouvre le navigateur.
- Réfléchir à une version sans Node chez l'utilisateur : `npm run build` produit une page statique (`app/dist`) qu'un petit
  serveur local suffit à servir ; le zip de distribution pourrait l'embarquer déjà construite.
- Vérifier le zip : ne pas embarquer `.venv`, `node_modules`, `data/` ; décider si les 96 images de `prototype/map/` (47 Mo)
  en font partie. Rappel : le sélecteur de dossier du navigateur gère mal les liens symboliques (copier, ne pas lier).
- Rappeler dans le script le navigateur recommandé (Chromium : enregistrement direct ; Firefox : export zip).
- Documenter la procédure dans le `README.md` (section « Démarrer » : 2 ou 3 lignes).
