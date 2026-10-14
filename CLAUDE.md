# CLAUDE.md — room_seat_mapper

Projet **indépendant d'eXamc** : ne rien écrire dans le dépôt eXamc ni dans sa mémoire.
Contexte et plan : lire `NOTES.md` en premier.

## Conventions
- Réponses et commentaires en français ; code, noms et identifiants en anglais ou français cohérent avec l'existant.
- Python ≥ 3.11 ; dépendances dans `pyproject.toml` ; tests avec pytest dans `tests/`.
- Ne pas modifier `prototype/map/` (images sources). Les résultats vont dans `prototype/coords/` et `prototype/check/`.
- Format de sortie fixe : CSV `x,y,label` en pixels de l'image, compatible avec l'outil `room_plans`.
- Pas de `git commit` sans demande ; le dépôt git n'est pas encore initialisé.

## Lancer le prototype
`python prototype/room_coords.py [salle ...]` (sans argument : toutes les salles non ignorées dans `prototype/rooms.json`).

## Points d'attention
- Toujours regarder les images de contrôle avant de conclure : un nombre de places plausible ne prouve pas que c'est correct.
- Les options de `rooms.json` (`split`, `crop`, `desk`, `thin`, `fill`, `merge`, `start`, `skip`) sont décrites dans `NOTES.md`.
