# État du traitement

Généré par `room_coords.py`. `coords/<salle>.csv` = x,y,label en pixels de `map/<salle>.jpg`; `check/<salle>.jpg` = points rouges + numéros.

## Traitées automatiquement (65)

Une place = centre d'une table. Numérotation en serpentin depuis le côté du bureau enseignant (détecté), sinon côté droit.

| Salle | Résultat |
|---|---|
| AAC_006 | 15 places, côté right (bureau détecté), table 280x136px |
| AAC_008 | 30 places, côté right (bureau détecté), table 136x64px |
| AAC_014 | 30 places, côté right (bureau détecté), table 136x64px |
| AAC_020 | 30 places, côté right (bureau détecté), table 184x88px |
| AAC_108 | 30 places, côté right (bureau détecté), table 136x64px |
| AAC_114 | 30 places, côté right (bureau détecté), table 136x64px |
| AAC_120 | 30 places, côté right (bureau détecté), table 136x64px |
| AAC_132 | 30 places, côté left (bureau détecté), table 136x64px |
| AAC_137 | 42 places, côté right (bureau détecté), table 136x64px |
| AAC_231 | 72 places, côté left (bureau détecté), table 136x64px |
| BC_01 | 42 places, côté right (bureau détecté), table 136x64px |
| BC_07 | 34 places, côté right, table 176x112px |
| BC_08 | 34 places, côté right, table 176x120px |
| BS_150 | 32 places, côté top (bureau détecté), table 136x64px |
| BS_160 | 41 places, côté top (bureau détecté), table 136x64px |
| BS_170 | 36 places, côté bottom (bureau détecté), table 136x64px |
| BS_260 | 35 places, côté left (bureau détecté), table 136x64px |
| BS_270 | 30 places, côté top (bureau détecté), table 136x64px |
| CE_1100 | 32 places, côté right (bureau détecté), table 160x80px |
| CE_1101 | 32 places, côté left (bureau détecté), table 160x80px |
| CE_1103 | 32 places, côté left (bureau détecté), table 160x80px |
| CE_1104 | 35 places, côté right (bureau détecté), table 136x64px |
| CE_1105 | 36 places, côté bottom (bureau détecté), table 136x64px |
| CE_1106 | 50 places, côté left (bureau détecté), table 136x64px |
| CE_1515_bas | 64 places, côté top (bureau détecté), table 136x64px |
| CH_B3_30 | 36 places, côté left (bureau détecté), table 48x24px |
| CM1111 | 18 places, côté right, table 144x96px |
| CM1112 | 21 places, côté right, table 144x96px |
| CM_0_11 | 28 places, côté left (bureau détecté), table 48x24px |
| CM_0_13 | 30 places, côté left (bureau détecté), table 48x24px |
| CM_1105 | 48 places, côté bottom (bureau détecté), table 144x72px |
| CM_1106 | 30 places, côté top (bureau détecté), table 144x72px |
| CM_1113 | 9 places, côté right (bureau détecté), table 328x160px |
| CM_1120 | 50 places, côté right, table 144x72px |
| CM_1121 | 50 places, côté right, table 144x72px |
| CM_1221 | 31 places, côté right, table 136x72px |
| CO_020 | 39 places, côté bottom (bureau détecté), table 200x44px |
| CO_021 | 48 places, côté bottom (bureau détecté), table 80x40px |
| CO_023 | 39 places, côté right, table 200x44px |
| CO_260 | 20 places, côté right, table 184x64px |
| CO_4 | 35 places, côté right, table 184x88px |
| CO_5 | 39 places, côté bottom (bureau détecté), table 128x88px |
| CO_6 | 39 places, côté right (bureau détecté), table 128x88px |
| GC_A3_31 | 40 places, côté bottom (bureau détecté), table 48x24px |
| GC_B3_31 | 35 places, côté left (bureau détecté), table 48x24px |
| GC_C3_30 | 45 places, côté left (bureau détecté), table 48x24px |
| GR_A3_32 | 28 places, côté left (bureau détecté), table 48x24px |
| INF_019 | 25 places, côté right (bureau détecté), table 136x64px |
| INF_1 | 56 places, côté bottom (bureau détecté), table 152x76px |
| INF_119 | 23 places, côté right, table 208x104px |
| INF_2 | 70 places, côté bottom (bureau détecté), table 48x24px |
| INJ_218 | 50 places, côté right (bureau détecté), table 48x24px |
| INM_10 | 31 places, côté top (bureau détecté), table 88x48px |
| INM_11 | 21 places, côté right, table 128x64px |
| INM_200 | 34 places, côté right, table 168x44px |
| INM_202 | 36 places, côté right (bureau détecté), table 136x32px |
| MA_A1_10 | 59 places, côté left (bureau détecté), table 48x32px |
| MA_A1_12 | 26 places, côté right, table 136x64px |
| MA_A3_30 | 30 places, côté bottom (bureau détecté), table 144x72px |
| MA_A3_31 | 29 places, côté right (bureau détecté), table 144x72px |
| MA_B1_11 | 42 places, côté right, table 128x56px |
| PO_01 | 113 places, côté right (bureau détecté), table 80x48px |
| PO_01_exam | 122 places, côté right (bureau détecté), table 80x48px |
| SG_0211 | 48 places, côté bottom (bureau détecté), table 136x64px |
| SG_0213 | 40 places, côté bottom (bureau détecté), table 136x64px |

## Non traitées (31)

| Salle | Raison |
|---|---|
| BCH_2201 | plan sans tables identifiables |
| CE_1515_haut | plan de salle vide, pas de places |
| CE_1_1 | amphi à sièges (modèle de siège à définir |
| CE_1_1_90 | amphi à sièges, plan tourné |
| CE_1_2 | amphi à sièges |
| CE_1_3 | amphi à sièges |
| CE_1_4 | amphi à sièges |
| CE_1_5 | amphi à sièges |
| CE_1_6 | amphi incurvé |
| CM1113 | image trop petite / plan partiel |
| CM_1_1 | amphi à sièges |
| CM_1_2 | amphi à sièges |
| CM_1_3 | amphi à sièges |
| CM_1_4 | bancs longs, pas de tables individuelles |
| CM_1_5 | bancs longs, pas de tables individuelles |
| CO_02 | amphi en diagonale |
| CO_03 | amphi en diagonale |
| CO_1 | amphi en diagonale |
| GR_B3_30 | tables coupées par la grille du plan |
| ME_B3_31 | tables avec écrans dessinés, détection impossible |
| MXF_014 | tables en diagonale |
| SG_1138 | amphi incurvé |
| STCC | grand plan multi-zones (807 places |
| STCC_B | grand plan multi-zones (807 places |
| STCC_C | grand plan multi-zones (807 places |
| STCC_D | grand plan multi-zones (807 places |
| STCC_E | grand plan multi-zones (807 places |
| STCC_F | grand plan multi-zones (807 places |
| STCC_G | grand plan multi-zones (807 places |
| STCC_H | grand plan multi-zones (807 places |
| STCC_mark | grand plan multi-zones (807 places |

## Rollback du recollage des tables (`merge`)
- `merge` est désactivé par défaut (option par salle dans `rooms.json`). Les salles BS_160/170/260/270 et SG_0211 retrouvent donc des tables manquantes ; BS_150 reste complète (thin + fill).

## À vérifier à la main
- Salles voisines incluses : GC_A3_31, GR_A3_32, BS_260, BS_270, CE_1515_bas, SG_0213.
- Faux positifs possibles (marches d'escalier, petits éléments) : INF_1, MA_A1_10, CE_1103 (bords).
- CO_020 / CO_021 / CO_023 : une place par table longue (plusieurs personnes par table ?).
- INM_10, INM_11, INM_200, INM_202 : tables en pyramide, positions et comptage incertains.
- BC_07, BC_08 : tables avec écrans dessinés.
- Bureau enseignant non détecté (départ côté droit par défaut) : lignes sans « bureau détecté ».
- Possibles tables manquantes non détectées automatiquement (ex. dernière colonne coupée par un mur) : à repérer sur `check/`.
- Réglages par salle : `rooms.json` (`split`, `crop`, `desk`, `thin`, `fill`, `merge`, `start`, `skip`).
