#!/usr/bin/env bash
# Applies pending SQL migrations from db/migrations (each file runs once, in order).
#   ./migrate_db.sh           apply pending
#   ./migrate_db.sh --status  show applied / pending
set -euo pipefail
cd "$(dirname "$0")"
source ./scripts/python_env.sh
python db/migrate.py "$@"
