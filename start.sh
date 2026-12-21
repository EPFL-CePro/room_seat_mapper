#!/usr/bin/env bash
# Installe (au premier lancement) puis démarre Room Seat Mapper : ./start.sh [--no-open]
#   1. vérifie Python (>= 3.11) et, si l'application doit être construite, Node (>= 20.19) et pnpm
#   2. crée l'environnement Python (.venv) et installe les dépendances
#   3. prépare data/ (copie les plans de prototype/map si data/images est vide)
#   4. lance la détection automatique si data/rooms est vide (ne touche jamais aux salles existantes)
#   5. construit l'application (app/dist) si nécessaire, la sert en local avec data/ (lecture et écriture) et ouvre le navigateur
# Variables : PORT (défaut 8765).
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$PWD
PORT=${PORT:-8765}
OPEN=1
[ "${1:-}" = "--no-open" ] && OPEN=0

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mErreur : %s\033[0m\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- 1. Python
say "Python"
command -v python3 >/dev/null || fail "python3 est introuvable. Installez-le : sudo apt install python3 python3-venv"
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' \
  || fail "Python 3.11 ou plus récent requis (trouvé : $(python3 --version 2>&1)). Installez une version plus récente."

if [ ! -x .venv/bin/python ]; then
  if command -v uv >/dev/null; then
    uv venv -q .venv
  else
    python3 -m venv .venv 2>/dev/null \
      || fail "impossible de créer l'environnement Python. Installez le module venv : sudo apt install python3-venv"
  fi
fi
if ! .venv/bin/python -c 'import room_seat_mapper, numpy, scipy, PIL' 2>/dev/null; then
  echo "Installation des dépendances Python (quelques minutes la première fois)…"
  if command -v uv >/dev/null; then
    uv pip install -q --python .venv/bin/python -e .
  else
    .venv/bin/python -m pip install --quiet -e . \
      || fail "l'installation des dépendances Python a échoué (connexion internet ?)."
  fi
fi
echo "Python prêt ($(.venv/bin/python --version))."

# ---------------------------------------------------------------- 2. Dossier de travail
say "Dossier de travail : $ROOT/data"
mkdir -p data/images data/rooms data/coords data/check
if [ -z "$(ls -A data/images 2>/dev/null)" ]; then
  [ -d prototype/map ] || fail "data/images est vide et prototype/map est absent : déposez-y les plans (<salle>.jpg)."
  echo "data/images est vide : copie des plans de prototype/map…"
  cp prototype/map/*.jpg data/images/   # copie (pas de lien) : le sélecteur de dossier du navigateur gère mal les liens
fi
echo "$(ls data/images/ 2>/dev/null | grep -ciE '\.(jpe?g|png|webp)$') plan(s) dans data/images."

# ---------------------------------------------------------------- 3. Détection
if [ -z "$(ls data/rooms/*.room.json 2>/dev/null)" ]; then
  say "Détection automatique des places (première fois seulement)"
  .venv/bin/python -m room_seat_mapper detect data || echo "(certaines salles ont échoué : voir ci-dessus ; l'application reste utilisable)"
else
  say "Détection : data/rooms contient déjà des salles, rien à refaire"
fi

# ---------------------------------------------------------------- 4. Application
say "Application"
stale() {
  [ -f app/dist/index.html ] || return 0
  [ -n "$(find app/src app/index.html app/package.json -newer app/dist/index.html -print -quit)" ]
}
if stale; then
  # Node et pnpm ne sont nécessaires que pour construire l'application (absents si app/dist est déjà fourni).
  if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh"; nvm install >/dev/null || true
  fi
  command -v node >/dev/null || fail "Node.js est introuvable (il sert à construire l'application).
  Installation conseillée : https://github.com/nvm-sh/nvm puis « nvm install » dans ce dossier,
  ou : sudo apt install nodejs (version 20.19 ou plus récente requise)."
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit((a===20&&b>=19)||a>=22 ? 0 : 1)' \
    || fail "Node $(node --version) est trop ancien : version 20.19 ou plus récente requise (« nvm install » dans ce dossier)."

  # pnpm : celui du système, sinon celui fourni avec Node par corepack (sans rien installer globalement)
  if command -v pnpm >/dev/null; then
    PNPM=(pnpm)
  elif command -v corepack >/dev/null; then
    PNPM=(corepack pnpm)
    export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  else
    fail "pnpm est introuvable (il sert à construire l'application).
  Installation : corepack enable pnpm   (fourni avec Node)
  ou : https://pnpm.io/installation"
  fi
  "${PNPM[@]}" --version >/dev/null 2>&1 || fail "pnpm ne démarre pas (« ${PNPM[*]} --version » pour voir le détail)."

  echo "Construction de l'application (pnpm $("${PNPM[@]}" --version))…"
  (cd app
   [ -d node_modules ] || { "${PNPM[@]}" install --frozen-lockfile >/dev/null 2>&1 || "${PNPM[@]}" install >/dev/null; }
   "${PNPM[@]}" exec vite build >/dev/null) || fail "la construction de l'application a échoué (relancer avec « cd app && ${PNPM[*]} install && ${PNPM[*]} exec vite build » pour voir le détail)."
else
  echo "app/dist est à jour."
fi

# Port libre : PORT, sinon le suivant, etc.
while python3 -c "import socket,sys; s=socket.socket(); sys.exit(0 if s.connect_ex(('127.0.0.1', $PORT)) == 0 else 1)"; do
  PORT=$((PORT + 1))
done
URL="http://127.0.0.1:$PORT/"

.venv/bin/python -m room_seat_mapper serve data --static app/dist --port "$PORT" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT INT TERM
sleep 1
kill -0 $SERVER 2>/dev/null || fail "le serveur local n'a pas démarré sur le port $PORT."

cat <<EOF

Room Seat Mapper est prêt : $URL

  • L'application charge directement $ROOT/data (aucune fenêtre de choix de dossier) et
    enregistre dans ce dossier automatiquement, avec n'importe quel navigateur.
  • Ctrl+C dans ce terminal arrête l'application.
EOF

if [ "$OPEN" = 1 ] && command -v xdg-open >/dev/null; then xdg-open "$URL" >/dev/null 2>&1 || true; fi
wait $SERVER