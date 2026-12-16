# Sourced by the other scripts: creates backend/.venv on first use and installs requirements.
VENV=backend/.venv
if [ ! -d "$VENV" ]; then
  echo "Creating Python virtual environment ..."
  python3 -m venv "$VENV"
fi
# shellcheck disable=SC1091
source "$VENV/bin/activate"
REQ_STAMP="$VENV/.requirements.sha"
REQ_SHA=$(sha256sum backend/requirements.txt | cut -d' ' -f1)
if [ ! -f "$REQ_STAMP" ] || [ "$(cat "$REQ_STAMP")" != "$REQ_SHA" ]; then
  echo "Installing Python packages ..."
  pip install -q --upgrade pip
  pip install -q -r backend/requirements.txt
  echo "$REQ_SHA" > "$REQ_STAMP"
fi
if [ ! -f .env ]; then
  echo ".env is missing — run ./build_db.sh first."; exit 1
fi
