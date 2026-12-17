#!/usr/bin/env bash
# Déploie les résultats pour eXamc :
#   data/coords/<salle>.csv          → <dossier cible>/csv/
#   data/images/<salle>.{jpg,…,webp} → <dossier cible>/map/
#
# Usage : [EXAMC_DEV_DIR=<dossier>] ./deploy.sh [-n] [-y] [-p <projet>] prod|staging|dev
#
# Garanties :
#   - la cible (prod, staging ou dev) est obligatoire ;
#   - avant tout envoi, copie complète du dossier cible dans <parent>/rooms_plans_backups/rooms_plans-<date> ;
#   - csv/ et map/ reflètent le projet : fichiers ajoutés, mis à jour, et SUPPRIMÉS s'ils n'existent plus en local
#     (rsync --delete). Seuls les types gérés sont concernés (*.csv dans csv/, images dans map/) : tout autre
#     fichier de ces dossiers est laissé tel quel. Les suppressions sont listées avant l'envoi ;
#   - prod/staging : rsync par SSH (root), puis chown -R examc:examc sur le dossier distant ;
#   - dev : copie dans le dossier local $EXAMC_DEV_DIR (défaut : dev-deploy/rooms_plans à côté de ce script),
#     sans SSH ni chown (fichiers à l'utilisateur courant) ;
#   - réglages locaux (EXAMC_DEV_DIR) : variable d'environnement, sinon fichier .env (voir .env.example) ;
#   - -n : simulation (rien n'est copié, sauvegardé ni modifié).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"

# Réglages locaux : .env à côté du script (voir .env.example). L'environnement reste prioritaire.
if [ -f "$HERE/.env" ]; then
  env_dev_dir="${EXAMC_DEV_DIR-}"
  set -a
  # shellcheck source=/dev/null
  . "$HERE/.env"
  set +a
  [ -z "$env_dev_dir" ] || EXAMC_DEV_DIR="$env_dev_dir"
fi
REMOTE_USER=root
REMOTE_DIR=/srv/examc/private_media/rooms_plans
DEV_DIR="${EXAMC_DEV_DIR:-$HERE/dev-deploy/rooms_plans}"
OWNER=examc
GROUP=examc

usage() {
  cat >&2 <<EOF
Usage : $0 [options] prod|staging|dev

  prod      root@examc.epfl.ch:$REMOTE_DIR
  staging   root@examc-staging.epfl.ch:$REMOTE_DIR
  dev       dossier local \$EXAMC_DEV_DIR (actuellement : $DEV_DIR)

Options :
  -n, --dry-run        simulation : montre ce qui serait envoyé, ne modifie rien
  -y, --yes            pas de confirmation (prod)
  -p, --project DIR    dossier de projet (défaut : data, à côté de ce script)
  -h, --help           cette aide

Synchronise coords/*.csv avec <cible>/csv/ et images/* avec <cible>/map/ (y compris les suppressions),\naprès sauvegarde complète
dans <parent de la cible>/rooms_plans_backups/ ; prod/staging : puis chown -R $OWNER:$GROUP.
EOF
  exit "${1:-2}"
}

die() { echo "Erreur : $*" >&2; exit 1; }

# ------------------------------------------------------------------------------------------------ arguments
TARGET=""
DRY_RUN=0
ASSUME_YES=0
PROJECT="$HERE/data"
while [ $# -gt 0 ]; do
  case "$1" in
    -n|--dry-run) DRY_RUN=1 ;;
    -y|--yes) ASSUME_YES=1 ;;
    -p|--project) [ $# -ge 2 ] || usage; PROJECT="$2"; shift ;;
    -h|--help) usage 0 ;;
    prod|staging|dev) [ -z "$TARGET" ] || die "une seule cible"; TARGET="$1" ;;
    *) echo "Argument inconnu : $1" >&2; usage ;;
  esac
  shift
done

case "$TARGET" in
  prod) HOST=examc.epfl.ch ;;
  staging) HOST=examc-staging.epfl.ch ;;
  dev) HOST="" ;;
  "") echo "Cible obligatoire : prod, staging ou dev." >&2; usage ;;
esac

if [ -n "$HOST" ]; then
  DEST="$REMOTE_USER@$HOST"
  DIR="$REMOTE_DIR"
  WHERE="$DEST:$DIR"
else
  DEST=""
  case "$DEV_DIR" in /*) ;; *) DEV_DIR="$PWD/$DEV_DIR" ;; esac   # chemin absolu
  DIR="${DEV_DIR%/}"
  WHERE="$DIR"
fi
BACKUP="$(dirname "$DIR")/rooms_plans_backups/$(basename "$DIR")-$(date +%Y%m%d-%H%M%S)"

# ---------------------------------------------------------------------------------------- vérifications locales
command -v rsync >/dev/null || die "rsync introuvable"
[ -z "$HOST" ] || command -v ssh >/dev/null || die "ssh introuvable"

[ -d "$PROJECT/coords" ] || die "$PROJECT/coords introuvable"
[ -d "$PROJECT/images" ] || die "$PROJECT/images introuvable"

shopt -s nullglob nocaseglob
csvs=("$PROJECT"/coords/*.csv)
images=("$PROJECT"/images/*.{jpg,jpeg,png,webp})
shopt -u nullglob nocaseglob
# Garde-fou : avec --delete, un dossier local vide viderait le dossier cible correspondant.
[ ${#csvs[@]} -gt 0 ] || die "aucun CSV dans $PROJECT/coords : refus (cela supprimerait tous les CSV de la cible)"
[ ${#images[@]} -gt 0 ] || die "aucune image dans $PROJECT/images : refus (cela supprimerait toutes les images de la cible)"

# Salles incomplètes : simple avertissement
declare -A has_image=()
for f in "${images[@]}"; do b=${f##*/}; has_image[${b%.*}]=1; done
missing=()
for f in "${csvs[@]}"; do b=${f##*/}; [ -n "${has_image[${b%.*}]:-}" ] || missing+=("${b%.*}"); done
[ ${#missing[@]} -eq 0 ] || echo "Attention : CSV sans image pour ${missing[*]}" >&2

echo "Cible      : $TARGET ($WHERE)"
echo "Source     : $PROJECT"
echo "Envoi      : ${#csvs[@]} CSV → csv/, ${#images[@]} image(s) → map/"
echo "Sauvegarde : $BACKUP"
[ "$DRY_RUN" -eq 0 ] || echo "SIMULATION : rien ne sera modifié."

# ------------------------------------------------------------------------------- exécution : SSH ou locale
# `on_target` exécute un script bash (sur l'entrée standard) sur la cible ; `TO` préfixe les destinations rsync.
# --delete : supprime à la cible ce qui n'existe plus en local. Les filtres limitent la synchronisation (et donc
# les suppressions) aux types gérés : un fichier exclu par le filtre n'est jamais supprimé (pas de --delete-excluded).
# Les sous-dossiers sont exclus aussi (« * » final).
RSYNC=(rsync -rlt --delete --itemize-changes --human-readable)
CSV_FILTER=(--include='*.[cC][sS][vV]' --exclude='*')
IMG_FILTER=(--include='*.[jJ][pP][gG]' --include='*.[jJ][pP][eE][gG]' --include='*.[pP][nN][gG]'
            --include='*.[wW][eE][bB][pP]' --exclude='*')
if [ -n "$HOST" ]; then
  # Une seule connexion SSH pour toutes les étapes (une seule demande de mot de passe / clé)
  CONTROL="${TMPDIR:-/tmp}/examc-deploy-$$"
  SSH_OPTS=(-o ControlMaster=auto -o "ControlPath=$CONTROL" -o ControlPersist=120)
  trap 'ssh -o "ControlPath=$CONTROL" -O exit "$DEST" >/dev/null 2>&1 </dev/null || true' EXIT
  on_target() { ssh "${SSH_OPTS[@]}" "$DEST" bash -s -- "$@"; }
  RSYNC+=(-e "ssh ${SSH_OPTS[*]}")
  TO="$DEST:"
else
  on_target() { bash -s -- "$@"; }
  TO=""
fi

# ------------------------------------------------------------------------------- suppressions prévues
# Simulation préalable : liste ce qui serait supprimé (rien si la cible n'existe pas encore).
planned_deletions() {
  { "${RSYNC[@]}" --dry-run "${CSV_FILTER[@]}" "$PROJECT/coords/" "$TO$DIR/csv/" 2>/dev/null | sed -n 's/^\*deleting *//p' | sed 's|^|csv/|'
    "${RSYNC[@]}" --dry-run "${IMG_FILTER[@]}" "$PROJECT/images/" "$TO$DIR/map/" 2>/dev/null | sed -n 's/^\*deleting *//p' | sed 's|^|map/|'
  } || true
}
mapfile -t deletions < <(planned_deletions)
if [ ${#deletions[@]} -gt 0 ]; then
  echo "Suppressions : ${#deletions[@]} fichier(s) absent(s) en local seront supprimés de la cible :"
  printf '  %s\n' "${deletions[@]:0:30}"
  [ ${#deletions[@]} -le 30 ] || echo "  … et $(( ${#deletions[@]} - 30 )) autre(s)"
else
  echo "Suppressions : aucune"
fi

if [ "$TARGET" = prod ] && [ "$DRY_RUN" -eq 0 ] && [ "$ASSUME_YES" -eq 0 ]; then
  read -r -p "Déployer en PRODUCTION (${#deletions[@]} suppression(s)) ? [o/N] " answer
  case "$answer" in o|O|oui|y|Y|yes) ;; *) echo "Abandon."; exit 1 ;; esac
fi

[ "$DRY_RUN" -eq 0 ] || RSYNC+=(--dry-run)

# ------------------------------------------------------------------------------- préparation et sauvegarde
# Vérifie l'utilisateur et le groupe (prod/staging), sauvegarde le dossier existant, crée csv/ et map/.
if [ "$DRY_RUN" -eq 0 ]; then
  check_owner=1
  [ -n "$HOST" ] || check_owner=0
  on_target "$DIR" "$BACKUP" "$OWNER" "$GROUP" "$check_owner" <<'SCRIPT'
set -euo pipefail
dir=$1 backup=$2 owner=$3 group=$4 check_owner=$5
if [ "$check_owner" = 1 ]; then
  getent passwd "$owner" >/dev/null || { echo "Erreur : utilisateur $owner absent sur $(hostname)" >&2; exit 1; }
  getent group "$group" >/dev/null || { echo "Erreur : groupe $group absent sur $(hostname)" >&2; exit 1; }
fi
if [ -d "$dir" ]; then
  [ ! -e "$backup" ] || { echo "Erreur : $backup existe déjà" >&2; exit 1; }
  mkdir -p "$(dirname "$backup")"
  cp -a "$dir" "$backup"
  echo "Sauvegarde faite : $backup ($(du -sh "$backup" | cut -f1))"
else
  echo "Pas de dossier existant à sauvegarder ($dir)."
fi
mkdir -p "$dir/csv" "$dir/map"
SCRIPT
fi

# ------------------------------------------------------------------------------------------------- envoi
echo "--- CSV"
"${RSYNC[@]}" "${CSV_FILTER[@]}" "$PROJECT/coords/" "$TO$DIR/csv/"
echo "--- images"
"${RSYNC[@]}" "${IMG_FILTER[@]}" "$PROJECT/images/" "$TO$DIR/map/"

# ------------------------------------------------------------------------------------- propriétaire, contrôle
if [ "$DRY_RUN" -eq 0 ]; then
  do_chown=1
  [ -n "$HOST" ] || do_chown=0
  on_target "$DIR" "$OWNER" "$GROUP" "$do_chown" <<'SCRIPT'
set -euo pipefail
dir=$1 owner=$2 group=$3 do_chown=$4
[ "$do_chown" != 1 ] || chown -R "$owner:$group" "$dir"
echo "Cible : $(find "$dir/csv" -maxdepth 1 -type f | wc -l) fichier(s) dans csv/, $(find "$dir/map" -maxdepth 1 -type f | wc -l) dans map/."
SCRIPT
  echo "Déploiement $TARGET terminé. Sauvegarde : $BACKUP"
else
  echo "Simulation terminée (sans sauvegarde ni chown) : relancer sans -n pour déployer."
fi