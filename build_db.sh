#!/usr/bin/env bash
# Creates the PostgreSQL role + database for Nature Best (and .env with fresh random secrets).
#
#   ./build_db.sh            create role/database if missing (local PostgreSQL, or Docker if no local server)
#   ./build_db.sh --docker   use the PostgreSQL container from docker-compose.yml
#   ./build_db.sh --fresh    DROP and recreate the database (all data is lost — asks first)
set -euo pipefail
cd "$(dirname "$0")"

ENV_FILE=.env
FRESH=0; USE_DOCKER=0; YES=0
for a in "$@"; do
  case "$a" in
    --fresh) FRESH=1 ;;
    --docker) USE_DOCKER=1 ;;
    -y|--yes) YES=1 ;;
    *) echo "unknown option $a"; exit 1 ;;
  esac
done

# 1) .env with random secrets (only blanks are filled; existing values are kept)
python3 scripts/make_env.py
set -a; source "$ENV_FILE"; set +a

# 2) pick local PostgreSQL or Docker
pg_up() { pg_isready -h "$DB_HOST" -p "$DB_PORT" >/dev/null 2>&1; }
if [ $USE_DOCKER -eq 0 ] && ! command -v psql >/dev/null 2>&1; then USE_DOCKER=1; fi
if [ $USE_DOCKER -eq 0 ] && ! pg_up; then
  if command -v docker >/dev/null 2>&1; then USE_DOCKER=1
  else echo "PostgreSQL is not running on $DB_HOST:$DB_PORT and Docker is not installed."; exit 1; fi
fi

if [ $USE_DOCKER -eq 1 ]; then
  echo "Using Docker PostgreSQL (docker-compose.yml) ..."
  if [ $FRESH -eq 1 ]; then
    [ $YES -eq 1 ] || { read -rp "Delete ALL data in the Docker database? type yes: " ok; [ "$ok" = yes ] || exit 1; }
    docker compose down -v
  fi
  docker compose up -d db   # docker compose reads ./.env automatically
  echo -n "Waiting for database"
  for _ in $(seq 1 30); do
    if docker compose exec -T db pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then echo " ready."; break; fi
    echo -n "."; sleep 1
  done
  echo "Database '$DB_NAME' is ready. Next: ./migrate_db.sh"
  exit 0
fi

# 3) local PostgreSQL: run admin SQL as the postgres superuser
if [ "${PGADMIN_USE_SUDO:-auto}" != no ] && [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && id postgres >/dev/null 2>&1; then
  PSQL=(sudo -u postgres psql -v ON_ERROR_STOP=1 -q)
else
  PSQL=(psql -v ON_ERROR_STOP=1 -q -h "$DB_HOST" -p "$DB_PORT" -U "${PGADMIN_USER:-postgres}")
fi

if [ $FRESH -eq 1 ]; then
  [ $YES -eq 1 ] || { read -rp "DROP database '$DB_NAME' and ALL its data? type yes: " ok; [ "$ok" = yes ] || exit 1; }
  "${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE);"
  echo "Dropped $DB_NAME."
fi

"${PSQL[@]}" -d postgres -v u="$DB_USER" -v p="$DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'u', :'p')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'u') \gexec
SELECT format('ALTER ROLE %I PASSWORD %L', :'u', :'p') \gexec
SQL
"${PSQL[@]}" -d postgres -v d="$DB_NAME" -v u="$DB_USER" <<'SQL'
SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8''', :'d', :'u')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'d') \gexec
SQL
"${PSQL[@]}" -d "$DB_NAME" -c "REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT ALL ON SCHEMA public TO \"$DB_USER\"; ALTER SCHEMA public OWNER TO \"$DB_USER\";"

echo "Database '$DB_NAME' (owner '$DB_USER') is ready. Next: ./migrate_db.sh"
