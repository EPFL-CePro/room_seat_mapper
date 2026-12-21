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
- **Droite — la salle** : boutons Valider / À corriger (statut à faire / fait), **Renommer…** (renomme tous les fichiers
  de la salle : `images/`, `rooms/` — avec son `id` —, `coords/`, `check/`, `numbered/` ; refusé si le nom est déjà pris ;
  pas en mode « fichiers choisis un par un »), **Supprimer…** (après confirmation, déplace tous les fichiers de la salle
  dans `deleted/<salle>-<date>/` du dossier de projet : rien n'est effacé ; pour récupérer la salle, remettre les fichiers
  dans leurs dossiers), **commentaire** libre (enregistré dans
  `room.json`, champ `comment`, conservé si la détection est relancée) et état de l'enregistrement.

### Déplacer la vue

| Geste / touche | Effet |
|---|---|
| **Ctrl+molette** (ou pincement du pavé tactile) | zoom sous le curseur |
| Molette · Maj+molette (ou glisser à deux doigts) | défiler verticalement · horizontalement |
| Bouton du milieu, **Espace** + glisser, outil **✋** (H) | déplacer la vue |
| `+` `−` (ou les boutons) | zoom avant / arrière (pas de √2) |
| `1` · `2` | 100 % (1 pixel du plan = 1 pixel écran) · 50 % |
| `3` · `4` | cadrer la sélection · toutes les places |
| `5` (ou `0`), **Ajuster**, double-clic | page entière, ajustée à la fenêtre (et le reste quand on redimensionne la fenêtre) |
| `` ` `` | zoom précédent |
| Flèches (sans sélection) · **Ctrl+flèches** | défiler (avec une sélection, les flèches la déplacent) |

Le zoom courant s'affiche à côté d'**Ajuster**. Les pastilles gardent la même taille à l'écran quel que soit le zoom.

### Changer de salle
Cliquer dans la liste, boutons ◀ ▶ ou **Page préc. / Page suiv.** (ils suivent le filtre et la recherche).
Changer de salle enregistre d'abord la salle courante.

## 4. Les outils

| Outil | Touche | Gestes |
|---|---|---|
| **Sélection** | V | Clic = sélectionner · Maj+clic = ajouter/retirer · glisser dans le vide = encadrer · glisser une place = la déplacer (avec toute la sélection) · **Suppr.** = supprimer · Échap = tout désélectionner · Ctrl+A = tout sélectionner |
| **Ajouter** | A | Un clic **entre deux places consécutives** (ex. 5 et 6) y insère la place avec le numéro du milieu (6) : les suivantes sont renumérotées. Ailleurs, la place prend le numéro suivant. Un clic sur une place existante la sélectionne (pas de doublon). |
| **Transformer** | T | Avec **2 places ou plus sélectionnées**, un cadre à poignées les entoure : **coins** = redimensionner (Maj : mêmes proportions, Alt : depuis le centre) · **côtés** = étirer ou resserrer dans un sens · **rond au-dessus** = tourner autour du centre (Maj : pas de 15°) · **dedans** = déplacer (Maj : à l'horizontale ou à la verticale). Le cadre tourne avec les places. Ailleurs, l'outil sélectionne comme **Sélection**. Les numéros suivent leurs places ; un geste = une annulation (Ctrl+Z) |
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

### 5.3 Réorganiser une sélection — panneau « Places » (à droite)
Pour corriger une partie de la salle sans tout renuméroter. Sélectionner les places (clic, Maj+clic, cadre, Ctrl+A), ou
taper leurs **numéros** dans le champ du panneau (`5-12, 20`, puis Entrée). **Ctrl+I** inverse la sélection. Case
**Ordre** (barre d'outils) : relie les places dans l'ordre des numéros, avec le sens : on voit tout de suite un saut.

**Ordre** (les numéros restent 1..N sans trou ; les autres places gardent leur enchaînement) :

| Action | Touche | Effet |
|---|---|---|
| Inverser / échanger | R | inverse l'ordre de la sélection ; avec **2 places**, échange leurs numéros |
| Serpentin | N | renumérote la sélection en serpentin (règle de la salle) **avec ses propres numéros** : répare une zone en désordre |
| Avancer / Reculer | [ / ] | d'un rang ; un groupe se déplace d'un bloc |
| En premier / En dernier | Début / Fin | toute la sélection en tête ou à la fin, dans son ordre |
| Après n° … | | toute la sélection juste après ce numéro (0 = en tête) |
| N° 1 ici | | (1 place) elle devient n° 1 ; l'ordre tourne, rien d'autre ne change |
| ↺ / ↻ Numérotation | | fait tourner le **motif** de numérotation d'un quart de tour, **sans bouger les places** : ex. par colonnes depuis le haut-droite → ↻ → par rangées depuis le bas-droite. Le motif actuel est lu sur la sélection (coin du n° 1, sens du 1 vers le 2) ; la sélection garde ses numéros. Rangées droites seulement |

**Disposition** (les places déplacées passent en violet, « saisies à la main ») :

| Action | Touche | Effet |
|---|---|---|
| Déplacer | flèches | 1 px (Maj : 10 px) ; ou glisser à la souris (**Maj** pendant le glisser : seulement à l'horizontale ou à la verticale) |
| Aligner ─ / │ | | même hauteur / même colonne (à la médiane) |
| Aligner en grille | G | rangées et colonnes bien droites : même y par rangée, même x par colonne (places proches regroupées) ; les écarts ne changent pas |
| Répartir ↔ / ↕ | | espacement régulier entre les deux extrêmes (3 places ou plus) |
| Répartir sur la ligne | | régulièrement de la plus petite à la plus grande, dans l'ordre des numéros |
| Miroir ↔ / ↕ | | retourne la sélection dans son cadre ; les numéros suivent leurs places |
| Dupliquer | Ctrl+D | copies décalées, numérotées à la suite et sélectionnées (à glisser ensuite) |

Chaque action est une étape d'**annulation** (Ctrl+Z) et repasse la salle « à faire ». Un renumérotage complet ultérieur
(**Ligne de départ**) remplace l'ordre fait à la main.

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
