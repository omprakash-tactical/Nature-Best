"""Apply db/migrations/*.sql in order. Each file runs once, inside its own transaction.

usage:  python db/migrate.py            apply pending migrations
        python db/migrate.py --status   list applied / pending
"""
import hashlib
import os
import sys
from pathlib import Path

import psycopg

HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE / "migrations"


def load_env():
    env_file = HERE.parent / ".env"
    if env_file.exists():
        for line in env_file.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def main():
    load_env()
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is not set (see .env — run ./build_db.sh).")
    files = sorted(MIGRATIONS.glob("*.sql"))
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (
                            filename   TEXT PRIMARY KEY,
                            checksum   TEXT NOT NULL,
                            applied_at TIMESTAMPTZ NOT NULL DEFAULT now())""")
        applied = dict(conn.execute("SELECT filename, checksum FROM schema_migrations").fetchall())

        if "--status" in sys.argv:
            for f in files:
                print(("applied  " if f.name in applied else "PENDING  ") + f.name)
            return

        pending = 0
        for f in files:
            sql = f.read_text()
            checksum = hashlib.sha256(sql.encode()).hexdigest()
            if f.name in applied:
                if applied[f.name] != checksum:
                    print(f"WARNING: {f.name} changed after it was applied. "
                          f"Never edit an applied migration — add a new file instead.")
                continue
            print(f"applying {f.name} ...", end=" ", flush=True)
            with conn.transaction():
                conn.execute(sql)
                conn.execute("INSERT INTO schema_migrations (filename, checksum) VALUES (%s, %s)",
                             (f.name, checksum))
            print("ok")
            pending += 1
        print("Database is up to date." if pending == 0 else f"{pending} migration(s) applied.")


if __name__ == "__main__":
    main()
