#!/usr/bin/env bash
# Loads sample data (areas, products, customers, users, ~2 months of purchases/sales/udhar, assets, settlements).
# Run once on a fresh, migrated database. To start over: ./build_db.sh --fresh && ./migrate_db.sh && ./seed_db.sh
set -euo pipefail
cd "$(dirname "$0")"
source ./scripts/python_env.sh
python db/seed.py
