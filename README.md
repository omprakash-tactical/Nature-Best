# Nature Best — area-based sales, stock, udhar & settlement system

Python (Django REST API, **raw SQL, no ORM**) · PostgreSQL · React (Vite + Ant Design)

Modules: users & roles · areas · assets (warranty tracking) · distributors / customers / products ·
purchases (with "add to stock" checkbox) · stock & pricing (fixed or % markup) · sales with udhar ·
returns · udhar collection & ageing · monthly settlement with period lock · dashboard & reports · audit log.

---

## Quick start (4 commands)

Needs: **Python 3.11+**, **Node 18+**, and **PostgreSQL 14+** (installed locally, *or* Docker).

```bash
./build_db.sh      # creates .env with random secrets + the PostgreSQL role and database
./migrate_db.sh    # creates all tables, functions and roles/permissions (db/migrations/*.sql)
./seed_db.sh       # optional: sample areas, products, customers, users and ~2 months of business data
./start.sh         # starts the API (http://localhost:8000) and the web app (http://localhost:5173)
```

Log in as `admin`. **The sample passwords are not in the code** — open `.env` and use
`SEED_ADMIN_PASSWORD` (admin) or `SEED_USER_PASSWORD` (every other sample user). Change them after first login.

| Script | What it does |
|---|---|
| `./build_db.sh` | Creates `.env` (if missing) with random secrets, then the DB role + database. Uses local PostgreSQL; falls back to Docker (`docker-compose.yml`) if no local server. `--docker` forces Docker, `--fresh` drops and recreates the database (asks first). |
| `./migrate_db.sh` | Applies pending files in `db/migrations/` in order, once each (tracked in `schema_migrations`). `--status` lists them. |
| `./seed_db.sh` | Loads `db/seed/*.sql` and creates sample transactions through the real API, so stock, udhar and profit stay consistent. Only runs on an empty database. |
| `./start.sh` | Creates the Python venv / installs npm packages on first run, applies migrations, starts API + web app. `--prod` = gunicorn + built React; `--api` = API only. |

Start over with fresh data: `./build_db.sh --fresh && ./migrate_db.sh && ./seed_db.sh`

---

## Configuration: everything is in `.env`

All secrets and settings live in **one `.env` file at the project root**. It is listed in `.gitignore` and is
never committed. `.env.example` shows every key; `build_db.sh` copies it and fills every secret with a random value
(re-running only fills blanks, it never overwrites).

| Key | Purpose |
|---|---|
| `SECRET_KEY`, `JWT_SECRET` | Django and token-signing secrets (random, 50+ chars; app refuses to start if short) |
| `DB_*`, `DATABASE_URL` | PostgreSQL connection |
| `PGADMIN_USER` | Superuser used only by `build_db.sh` to create the role/database |
| `ACCESS_TOKEN_MINUTES`, `REFRESH_TOKEN_HOURS` | Token lifetimes |
| `LOGIN_MAX_FAILURES`, `LOGIN_LOCKOUT_MINUTES`, `THROTTLE_*` | Brute-force protection and rate limits |
| `API_HOST`, `API_PORT`, `WEB_PORT`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` | Network settings |
| `MAX_UPLOAD_MB`, `MEDIA_ROOT` | Asset document uploads |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_USER_PASSWORD` | Sample-data logins |

For production set `DEBUG=False`, your real domain in `ALLOWED_HOSTS` / `CORS_ALLOWED_ORIGINS`, and run behind HTTPS.

---

## Project layout

```
.env.example            all settings/secrets (copy → .env, git-ignored)
build_db.sh  migrate_db.sh  seed_db.sh  start.sh
docker-compose.yml      optional PostgreSQL container

db/                     ← ALL SQL lives here
  migrations/
    001_schema.sql            tables, constraints, indexes
    002_core_functions.sql    core logic in PostgreSQL: stock posting, doc numbers, period lock,
                              udhar balance, area access, append-only ledgers
    003_reference_data.sql    roles + default permission matrix, units, asset categories
  queries/              every query the API runs, as named queries (-- name: ...)
    accounts.sql  masters.sql  assets.sql  purchases.sql  inventory.sql
    sales.sql  settlements.sql  dashboard.sql  audit.sql  system.sql
  seed/01_masters.sql   sample areas, products, distributors, customers
  migrate.py  seed.py

backend/                Django + DRF used only as the HTTP layer (DATABASES = {} → ORM impossible)
  api/db.py             loads db/queries/*.sql, runs them with bound parameters, 1 transaction per request
  api/auth.py           JWT, password hashing, role/area permission helpers
  api/views/*.py        endpoints per module
frontend/               React app (Vite, Ant Design, Recharts)
```

### How the raw-SQL layer works

```sql
-- db/queries/sales.sql
-- name: get_sale
SELECT ... FROM sales s ... WHERE s.id = %(id)s AND s.area_id = ANY(%(area_ids)s);
```
```python
sale = db.one("sales.get_sale", id=pk, area_ids=request.user.area_ids)
```
Parameters are always sent to PostgreSQL separately from the SQL text (psycopg binding), so user input can never
change a query. To change a query, edit the `.sql` file; to change the schema, **add a new numbered file** in
`db/migrations/` (never edit one that's already applied — `migrate.py` warns if you do).

---

## Business rules (as built)

**Areas** — every user (except Admin, who sees all) is assigned one or more areas and only ever sees those areas'
customers, stock, sales, udhar, settlements and dashboard. The API checks the area on every request; the area picker
in the header filters every page.

**Roles** — Admin, Executive, Supervisor, Employee, Driver, Loader. Defaults:

| | Admin | Executive | Supervisor | Employee | Driver | Loader |
|---|---|---|---|---|---|---|
| Users / areas | full | view | – | – | – | – |
| Assets | full | full | view | – | – | – |
| Purchases | full | full | create/view | – | – | – |
| Stock | full | full | edit price | view | view | view |
| Sales | full | full | full | create | create | – |
| Udhar | full | full | full | create | collect | – |
| Settlement | full | approve | create | – | – | – |
| Dashboard | all | own areas | own areas | own areas | – | – |

Admin can change any tick in **Administration → Roles & Permissions** (stored in `role_permissions`).

**Purchase → stock** — with "Add to stock" ticked, items enter stock on save; otherwise "Post to stock" later (once only).
Buying rate becomes a weighted average. Purchases already in stock can't be deleted (use a stock adjustment).

**Pricing** — Stock → Edit: *fixed selling rate* or *% markup on buying rate* (auto-updates when the buying rate changes).
Only roles with `sales.edit` can override the rate on a bill.

**Sales & udhar** — saving a bill deducts stock inside one transaction with a row lock (two people can't oversell
the same item). Walk-in bills must be fully paid. Unpaid amounts go to the customer's udhar ledger; a warning
(with confirm) appears when the credit limit is crossed. Bills are never edited — use a return.

**Monthly settlement** — the system calculates expected cash (cash sales + udhar collected − refunds) and expected
closing stock; you enter actual cash and physical counts and record gap adjustments (shortage, excess, damage, udhar
write-off, rounding). Submit → someone else approves (maker-checker) → stock differences and write-offs are posted and
the month is **locked** for that area. Only Admin can unlock (reason required, logged).

**Profit** — gross profit = sales − returns − cost of goods sold (buying rate at time of sale);
net profit = gross profit + stock losses (damage/adjustments/count differences) + settlement adjustments.

---

## Security

- JWT access tokens (15 min) + rotating refresh tokens (each works once; reuse logs the user out everywhere);
  logout / password change / deactivation revoke all sessions.
- Passwords hashed with PBKDF2; minimum length and common-password checks.
- Login lockout after repeated failures + rate limiting.
- Role **and** area checked server-side on every endpoint; area ids from the browser are never trusted.
- Raw SQL with bound parameters only (no string formatting) → no SQL injection.
- Stock and udhar ledgers and the audit log are append-only (database triggers block UPDATE/DELETE).
- Money is `NUMERIC` everywhere (never float); database CHECK constraints stop negative stock, walk-in udhar, etc.
- Uploads: type allow-list, content sniffing, size limit, random file names, served only to authorised users.
- CSV exports neutralise spreadsheet formulas; security headers; CORS limited to the web app origin.
- Every create/update/delete/approve/unlock/login is written to the audit log with user and IP.

---

## API

Base URL `/api/v1/` · interactive docs at `/api/docs/` · full endpoint list in [docs/API.md](docs/API.md).
Lists support `?page=`, `?page_size=`, `?search=`, `?area=<id>` and module-specific filters.
