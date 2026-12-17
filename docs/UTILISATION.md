# Utiliser Room Seat Mapper

Guide de l'interface web. Pour l'installation et le lancement, voir `README.md`.

## 1. Le principe

Pour chaque salle, on produit un fichier CSV `x,y,label` : un point par place (centre de la table, ou de la place le
long d'une table fixe), en **pixels de l'image du plan**, numéroté **1, 2, 3… sans trou**.

Le lot Python (`python -m room_seat_mapper detect <projet>`) pré-remplit les salles qu'il sait lire. L'interface sert à
**vérifier, corriger, et saisir les salles que le lot n'a pas pu traiter**.

Un projet est un dossier :

```
<projet>/
  images/   <salle>.jpg          les plans, .jpg/.png/.webp (jamais modifiés)
  rooms/    <salle>.room.json    l'état de travail de l'application
  coords/   <salle>.csv          le résultat : x,y,label
  check/    <salle>.jpg          le plan avec les places et numéros dessinés dessus
```

`coords/` ne contient que des CSV. `rooms/`, `coords/` et `check/` sont écrits ensemble.

## 2. Ouvrir un projet

**Avec `./start.sh` (cas normal) :** rien à faire. L'application charge directement le dossier `data/` et enregistre dedans
automatiquement (1,5 s après la dernière modification, au changement de salle et avec Ctrl+S), avec n'importe quel navigateur.
La page se **recharge toute seule** quand des fichiers de `data/images/` ou `data/rooms/` changent en dehors de
l'application (plan ajouté, détection relancée…) ou quand l'application est reconstruite ; la salle en cours est
enregistrée avant. Les enregistrements de l'application elle-même ne déclenchent pas de rechargement.
Les boutons ci-dessous ne servent que pour ouvrir un autre dossier, ou si la page est ouverte autrement (`npm run dev`).

La salle ouverte figure dans l'adresse (`?room=<salle>`) : un rechargement la rouvre, et un lien comme
`http://127.0.0.1:8765/?room=AAC_014` ouvre directement cette salle.

| Bouton | Navigateur | Effet |
|---|---|---|
| **Ouvrir un dossier (enregistrement direct)** | Chromium (Chrome, Edge) | Lit et **écrit directement** dans le dossier. |
| **Ouvrir un dossier** | tous | Lecture seule ; les modifications se récupèrent par **Exporter (zip)**. |
| **ou des fichiers** | tous | Même chose en choisissant des fichiers à la main. |

Le dossier choisi doit contenir `images/`. Les salles sans `rooms/<salle>.room.json` apparaissent « à faire ».

## 3. L'écran

- **Gauche — liste des salles** : nom, statut (couleur), nombre de places. Recherche par nom et filtre par statut.
  Un avertissement s'affiche si le `room.json` est invalide ou si l'image manque.
- **Centre — le plan** : points rouges numérotés, **violets** pour les places saisies à la main.
  Au-dessus : la barre d'outils, puis une ligne d'aide qui explique l'outil actif.
- **Droite — la salle** : boutons Valider / À corriger (statut à faire / fait) et état de l'enregistrement.

### Déplacer la vue
Molette ou pincement : zoom sous le curseur · glisser avec le bouton **✋** de la barre d'outils (touche H), le bouton du milieu, ou **Espace** +
glisser : déplacer · double-clic ou **Ajuster** : tout afficher · `+` `-` `0` et les flèches quand le plan a le focus.
Les pastilles gardent la même taille à l'écran quel que soit le zoom.

### Changer de salle
Cliquer dans la liste, boutons ◀ ▶ ou **Page préc. / Page suiv.** (ils suivent le filtre et la recherche).
Changer de salle enregistre d'abord la salle courante.

## 4. Les outils

| Outil | Touche | Gestes |
|---|---|---|
| **Sélection** | V | Clic = sélectionner · Maj+clic = ajouter/retirer · glisser dans le vide = encadrer · glisser une place = la déplacer (avec toute la sélection) · **Suppr.** = supprimer · Échap = tout désélectionner · Ctrl+A = tout sélectionner |
| **Ajouter** | A | Un clic **entre deux places consécutives** (ex. 5 et 6) y insère la place avec le numéro du milieu (6) : les suivantes sont renumérotées. Ailleurs, la place prend le numéro suivant. Un clic sur une place existante la sélectionne (pas de doublon). |
| **Combler entre 2** | I | Avec **deux places sélectionnées** (Maj+clic) : ajoute les places manquantes entre elles, régulièrement espacées (leur nombre est déduit de l'écart habituel entre places), numérotées à la suite de la plus petite. |
| **Ligne de départ** | L | Tracer une flèche, voir §5.1 |
| **Cliquer dans l'ordre** | O | Voir §5.2 |
| **✋ Main** | H | Déplacer la vue (comme Espace + glisser) |

**Annuler / Rétablir** : Ctrl+Z / Ctrl+Maj+Z (ou Ctrl+Y). Un glisser compte pour une seule étape.

Les numéros restent toujours **1..N sans trou** : supprimer une place renumérote les suivantes d'un cran.

## 5. Numéroter

Deux façons, à choisir selon la salle.

### 5.1 Ligne de départ — le plus rapide quand les places existent déjà
Outil **Ligne de départ** (L) : tracer une flèche **sur la 1re rangée, de la 1re place vers la suivante**. L'application en
déduit le côté de départ et le sens, puis renumérote toute la salle en **serpentin** : les rangées (ou colonnes) se suivent en
alternant le sens, et **une rangée continue à travers les allées**. Une flèche de moins de 25 px est refusée.

### 5.2 Cliquer dans l'ordre — pour numéroter à la main, ou saisir une salle de zéro
Outil **Cliquer dans l'ordre** (O) : on clique les places **dans l'ordre voulu**.
- Un clic sur une **place existante** lui donne le numéro suivant.
- Un clic **dans le vide crée une place** à cet endroit, avec le numéro suivant.
- **Entrée** (ou le bouton vert **Terminer**) valide · **Retour arrière** annule le dernier clic · **Échap** abandonne.
- Changer d'outil ou de salle valide les clics en cours. Quand toutes les places existantes sont cliquées, c'est validé tout seul.
- Les places non cliquées prennent les numéros suivants, dans leur ordre actuel.

## 6. Salles que la détection ne sait pas lire (amphis…)

Amphis à sièges, rangées courbes ou en diagonale : la détection les ignore, on les saisit à la main avec **Ajouter** (A) ou
**Cliquer dans l'ordre** (O), en suivant la règle de la salle (par exemple un siège sur deux et un banc sur deux).

## 7. Statuts

Deux états : `à faire` et `fait`. **Valider** passe la salle en « fait », **À corriger** la remet « à faire ». Modifier une
salle « faite » la repasse automatiquement en « à faire ». Les salles remplies par le lot restent « à faire » tant qu'on ne les
a pas vérifiées. (Les anciens `room.json` sont lus ainsi : `validated` → fait, tous les autres statuts → à faire.)

## 8. Enregistrer

- **Chromium, enregistrement direct** : automatique 1,5 s après la dernière modification, à chaque changement de salle, et
  avec **Ctrl+S**. Le panneau indique « Tout est enregistré dans le dossier ».
- **Firefox / lecture seule** : les modifications restent en mémoire ; **Exporter (zip)** télécharge `rooms/`, `coords/` et
  `check/` des salles modifiées, à copier dans le projet. Un avertissement apparaît si l'on ferme la page avant d'exporter.
- Une salle sans aucune place n'écrit pas de CSV.

## 9. Recettes

**Une salle ignorée par le lot, tables normales** : ouvrir la salle → **Cliquer dans l'ordre** (O) → cliquer chaque table
dans l'ordre du serpentin → Entrée → **Valider**.

**Même salle, en deux temps** : **Ajouter** (A) pour poser toutes les places dans n'importe quel ordre → **Ligne de départ**
(L) sur la 1re rangée → corriger au besoin → **Valider**.

**Une salle du lot où il manque des tables** : **Ajouter** (A) sur les tables manquantes → **Ligne de départ** (L) → **Valider**.

**Une salle du lot avec une salle voisine mélangée** : encadrer les places en trop → Suppr. → **Ligne de départ** (L).

**Mauvais sens ou mauvais côté de départ** : retracer la **ligne de départ** (L).

## 10. En cas de problème

- **Rien ne s'affiche** : le dossier doit contenir `images/<salle>.jpg` (ou `.png`, `.webp`).
- **« room.json invalide »** dans la liste : ouvrir le fichier, ou le supprimer pour repartir du plan seul.
- **Le plan ne fait pas la taille annoncée** : l'image a changé depuis la création du `room.json` ; vérifier les places.
- **Les raccourcis ne marchent pas** : le focus est dans un champ ; cliquer sur le plan puis réessayer.
- **« Échec de l'enregistrement »** : le message dit pourquoi (le plus souvent des numéros non consécutifs : renuméroter).
