"""Raw-SQL data layer (no ORM).

* All SQL lives in ../db/queries/*.sql as named queries:
      -- name: get_sale
      SELECT ... WHERE id = %(id)s;
  and is called as  db.one("sales.get_sale", id=5).
* Parameters are ALWAYS passed separately to PostgreSQL (psycopg binds them),
  never formatted into the SQL string → no SQL injection.
* One connection + one transaction per HTTP request (see DbTransactionMiddleware):
  committed when the response is 2xx/3xx, rolled back on any error.
"""
import atexit
import json
import re
import threading
from contextlib import contextmanager
from pathlib import Path

from django.conf import settings
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

QUERIES_DIR = Path(settings.BASE_DIR).parent / "db" / "queries"
_NAME_RE = re.compile(r"^--\s*name:\s*([a-zA-Z0-9_]+)\s*$", re.MULTILINE)

_pool = None
_local = threading.local()


def _load_queries():
    queries = {}
    for f in sorted(QUERIES_DIR.glob("*.sql")):
        module = f.stem
        parts = _NAME_RE.split(f.read_text())
        # parts = [preamble, name1, sql1, name2, sql2, ...]
        for name, sql in zip(parts[1::2], parts[2::2]):
            key = f"{module}.{name}"
            if key in queries:
                raise RuntimeError(f"Duplicate query name {key}")
            queries[key] = sql.strip().rstrip(";")
    return queries


QUERIES = _load_queries()


def sql(name):
    try:
        return QUERIES[name]
    except KeyError:
        raise KeyError(f"No query named '{name}' in db/queries") from None


def pool():
    global _pool
    if _pool is None:
        _pool = ConnectionPool(settings.DATABASE_URL, min_size=1, max_size=settings.DB_POOL_MAX,
                               kwargs={"row_factory": dict_row, "autocommit": False}, open=True)
        atexit.register(_pool.close)
    return _pool


def conn():
    """The current request's connection (acquired lazily)."""
    c = getattr(_local, "conn", None)
    if c is None:
        c = pool().getconn()
        _local.conn = c
    return c


def release(commit: bool):
    c = getattr(_local, "conn", None)
    if c is None:
        return
    _local.conn = None
    try:
        if commit:
            c.commit()
        else:
            c.rollback()
    finally:
        pool().putconn(c)


@contextmanager
def session():
    """For scripts (seed, tests): one transaction, committed at the end."""
    ok = False
    try:
        yield
        ok = True
    finally:
        release(commit=ok)


@contextmanager
def savepoint():
    with conn().transaction():
        yield


def _json_default(o):
    return o.isoformat() if hasattr(o, "isoformat") else str(o)  # Decimal, date, UUID → text


def _dumps(obj):
    return json.dumps(obj, default=_json_default)


def _params(p):
    return {k: (Jsonb(v, dumps=_dumps) if isinstance(v, dict) else v) for k, v in p.items()}


def all(name, /, **params):
    with conn().cursor() as cur:
        cur.execute(sql(name), _params(params))
        return cur.fetchall() if cur.description else []


def one(name, /, **params):
    with conn().cursor() as cur:
        cur.execute(sql(name), _params(params))
        return cur.fetchone() if cur.description else None


def scalar(name, /, **params):
    row = one(name, **params)
    return next(iter(row.values())) if row else None


def execute(name, /, **params):
    with conn().cursor() as cur:
        cur.execute(sql(name), _params(params))
        return cur.rowcount
