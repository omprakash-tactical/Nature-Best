#!/usr/bin/env bash
# Starts the API and the React app (ports from .env: API_PORT, WEB_PORT).
#   ./start.sh          development mode (auto-reload)
#   ./start.sh --prod   production mode: builds React, serves the API with gunicorn
#   ./start.sh --api    API only
set -euo pipefail
cd "$(dirname "$0")"
MODE=dev; API_ONLY=0
for a in "$@"; do
  case "$a" in --prod) MODE=prod ;; --api) API_ONLY=1 ;; *) echo "unknown option $a"; exit 1 ;; esac
done
   
source ./scripts/python_env.sh
set -a; source .env; set +a          # ports/hosts come from .env
API_HOST=${API_HOST:-127.0.0.1}; API_PORT=${API_PORT:-8000}; WEB_PORT=${WEB_PORT:-5173}
python db/migrate.py   # always bring the schema up to date (no-op if nothing pending)

if [ $API_ONLY -eq 0 ]; then
  command -v npm >/dev/null 2>&1 || { echo "Node.js/npm not found — install Node 18+ or use ./start.sh --api"; exit 1; }
  if [ ! -d frontend/node_modules ] || [ frontend/package.json -nt frontend/node_modules ]; then
    echo "Installing frontend packages ..."
    (cd frontend && npm install --no-audit --no-fund)
  fi
fi

PIDS=()
cleanup() { echo; echo "Stopping ..."; for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; wait; }
trap cleanup INT TERM EXIT

if [ "$MODE" = prod ]; then
  (cd backend && DEBUG=False gunicorn config.wsgi:application --bind "$API_HOST:$API_PORT" --workers 3 --access-logfile -) &
  PIDS+=($!)
  if [ $API_ONLY -eq 0 ]; then
    (cd frontend && npm run build && npx vite preview --host 0.0.0.0 --port "$WEB_PORT") &
    PIDS+=($!)
  fi
else
  (cd backend && python manage.py runserver "$API_HOST:$API_PORT") &
  PIDS+=($!)
  if [ $API_ONLY -eq 0 ]; then
    (cd frontend && npm run dev -- --host 0.0.0.0 --port "$WEB_PORT") &
    PIDS+=($!)
  fi
fi

echo
echo "  API      http://localhost:$API_PORT/api/v1/   (docs: http://localhost:$API_PORT/api/docs/)"
[ $API_ONLY -eq 0 ] && echo "  Web app  http://localhost:$WEB_PORT"
echo "  Press Ctrl+C to stop."
wait
