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
  images/   <salle>.jpg          les plans (jamais modifiés)
  rooms/    <salle>.room.json    l'état de travail de l'application
  coords/   <salle>.csv          le résultat : x,y,label
  check/    <salle>.jpg          le plan avec les places et numéros dessinés dessus
```

`coords/` ne contient que des CSV. `rooms/`, `coords/` et `check/` sont écrits ensemble.

## 2. Ouvrir un projet

| Bouton | Navigateur | Effet |
|---|---|---|
| **Ouvrir un dossier (enregistrement direct)** | Chromium (Chrome, Edge) | Lit et **écrit directement** dans le dossier. |
| **Ouvrir un dossier** | tous | Lecture seule ; les modifications se récupèrent par **Exporter (zip)**. |
| **ou des fichiers** | tous | Même chose en choisissant des fichiers à la main. |

Le dossier choisi doit contenir `images/`. Les salles sans `rooms/<salle>.room.json` apparaissent « à faire ».

## 3. L'écran

- **Gauche — liste des salles** : nom, statut (couleur), nombre de places. Recherche par nom et filtre par statut.
  Un avertissement s'affiche si le `room.json` est invalide ou si l'image manque.
- **Centre — le plan** : points rouges numérotés, **violets** pour les places saisies à la main, contour de salle en bleu.
  Au-dessus : la barre d'outils, puis une ligne d'aide qui explique l'outil actif.
- **Droite — la salle** : informations, statut, numérotation, bancs, contour, enregistrement.

### Déplacer la vue
Molette ou pincement : zoom sous le curseur · glisser avec l'outil **Main** (H), le bouton du milieu, ou **Espace** +
glisser : déplacer · double-clic ou **Ajuster** : tout afficher · `+` `-` `0` et les flèches quand le plan a le focus.
Les pastilles gardent la même taille à l'écran quel que soit le zoom.

### Changer de salle
Cliquer dans la liste, boutons ◀ ▶ ou **Page préc. / Page suiv.** (ils suivent le filtre et la recherche).
Changer de salle enregistre d'abord la salle courante.

## 4. Les outils

| Outil | Touche | Gestes |
|---|---|---|
| **Sélection** | V | Clic = sélectionner · Maj+clic = ajouter/retirer · glisser dans le vide = encadrer · glisser une place = la déplacer (avec toute la sélection) · **Suppr.** = supprimer · Échap = tout désélectionner · Ctrl+A = tout sélectionner |
| **Ajouter** | A | Un clic pose une place avec le numéro suivant. Un clic sur une place existante la sélectionne (pas de doublon). |
| **Contour** | C | Glisser un coin · clic sur un bord = nouveau coin · **Alt+clic** (ou clic droit) sur un coin = le retirer (3 coins minimum) |
| **Ligne de départ** | L | Tracer une flèche, voir §5.2 |
| **Cliquer dans l'ordre** | O | Voir §5.3 |
| **Banc** | B | Voir §6.1 |
| **Main** | H | Déplacer la vue |

**Annuler / Rétablir** : Ctrl+Z / Ctrl+Maj+Z (ou Ctrl+Y). Un glisser compte pour une seule étape.

Les numéros restent toujours **1..N sans trou** : supprimer une place renumérote les suivantes d'un cran.

## 5. Numéroter

Trois façons, à choisir selon la salle.

### 5.1 Renumérotation automatique (serpentin)
Dans **Numérotation** : choisir le **Départ** (le côté d'où l'on commence : à droite, à gauche, en haut, en bas — en
général le côté du bureau de l'enseignant) et la **1re rangée** (son sens), puis **Renuméroter (serpentin)**.
Les rangées (ou colonnes) se suivent en alternant le sens, et **une rangée continue à travers les allées**.

### 5.2 Ligne de départ — le plus rapide quand les places existent déjà
Outil **Ligne de départ** (L) : tracer une flèche **sur la 1re rangée, de la 1re place vers la suivante**. L'application en
déduit le côté de départ et le sens, puis renumérote toute la salle en serpentin. Une flèche de moins de 25 px est refusée.

### 5.3 Cliquer dans l'ordre — pour numéroter à la main, ou saisir une salle de zéro
Outil **Cliquer dans l'ordre** (O) : on clique les places **dans l'ordre voulu**.
- Un clic sur une **place existante** lui donne le numéro suivant.
- Un clic **dans le vide crée une place** à cet endroit, avec le numéro suivant.
- **Entrée** (ou le bouton vert **Terminer**) valide · **Retour arrière** annule le dernier clic · **Échap** abandonne.
- Changer d'outil ou de salle valide les clics en cours. Quand toutes les places existantes sont cliquées, c'est validé tout seul.
- Les places non cliquées prennent les numéros suivants, dans leur ordre actuel.

## 6. Cas particuliers

### 6.1 Amphis à tables fixes (une place sur deux)
Dans **Bancs (amphis)** : régler **Sièges** (le nombre de chaises dessinées sur le banc) et **Une place sur** (1, 2 ou 3).
Outil **Banc** (B) : tracer **du centre du 1er siège au centre du dernier**. Les places retenues sont posées en partant du
1er siège : 9 sièges, une place sur 2 → 1, 3, 5, 7, 9 (5 places) ; 5 sièges → 3 places. Un aperçu s'affiche pendant le tracé.
Quand tous les bancs sont posés, renuméroter (§5).

### 6.2 Rangées courbes
Dans **Numérotation**, **Rangées → courbes**. Il faut un **centre** : cliquer le centre des arcs, ou sélectionner au moins
3 places d'une même rangée puis **Centre d'après la sélection**. Choisir ensuite le départ (**côté centre** ou **côté
extérieur**) et le sens (**horaire** ou **antihoraire**), puis **Renuméroter**. La ligne de départ (L) marche aussi.

### 6.3 Contour de la salle
Le contour sert à repérer ce qui est hors de la salle principale. **Créer le contour** en propose un autour des places ;
l'ajuster avec l'outil Contour. **Retirer les places hors contour** supprime d'un coup ce qui dépasse (le nombre est indiqué).

## 7. Statuts

`à faire` → `auto` (rempli par le lot) → `à vérifier` → `validé`, plus `manuel` (saisi à la main) et `ignoré`.
**Valider** / **À corriger** changent le statut. Modifier une salle **validée** la repasse en « à vérifier » ; modifier une
salle « à faire » ou « ignorée » la passe en « manuel ».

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

**Une salle du lot où il manque des tables** : **Ajouter** (A) sur les tables manquantes → **Ligne de départ** (L) ou
**Renuméroter** → **Valider**.

**Une salle du lot avec une salle voisine mélangée** : encadrer les places en trop → Suppr. (ou contour puis **Retirer les
places hors contour**) → renuméroter.

**Mauvais sens ou mauvais côté de départ** : Départ et 1re rangée → **Renuméroter**, ou retracer la ligne de départ.

## 10. En cas de problème

- **Rien ne s'affiche** : le dossier doit contenir `images/<salle>.jpg`.
- **« room.json invalide »** dans la liste : ouvrir le fichier, ou le supprimer pour repartir du plan seul.
- **Le plan ne fait pas la taille annoncée** : l'image a changé depuis la création du `room.json` ; vérifier les places.
- **Les raccourcis ne marchent pas** : le focus est dans un champ ; cliquer sur le plan puis réessayer.
- **« Échec de l'enregistrement »** : le message dit pourquoi (le plus souvent des numéros non consécutifs : renuméroter).
