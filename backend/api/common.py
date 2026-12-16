"""Shared view helpers: pagination, query-param parsing, audit logging, money rounding."""
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from rest_framework import exceptions
from rest_framework.response import Response

from . import db
from .auth import client_ip

TWO = Decimal("0.01")


def q2(v):
    return Decimal(v or 0).quantize(TWO, rounding=ROUND_HALF_UP)


def page_params(request, default_size=25, max_size=200):
    try:
        page = max(int(request.query_params.get("page", 1)), 1)
        size = min(max(int(request.query_params.get("page_size", default_size)), 1), max_size)
    except ValueError:
        raise exceptions.ValidationError({"page": "Must be a number."})
    return {"limit": size, "offset": (page - 1) * size}, page, size


def paginated(rows, page, size):
    total = rows[0]["total_count"] if rows else 0
    for r in rows:
        r.pop("total_count", None)
    return Response({"count": total, "page": page, "page_size": size, "results": rows})


def list_page(request, query, **params):
    p, page, size = page_params(request)
    return paginated(db.all(query, **params, **p), page, size)


def qp_str(request, name):
    v = request.query_params.get(name)
    return v.strip() if v and v.strip() else None


def qp_int(request, name):
    v = request.query_params.get(name)
    if v in (None, ""):
        return None
    if not v.isdigit():
        raise exceptions.ValidationError({name: "Must be a number."})
    return int(v)


def qp_bool(request, name):
    v = request.query_params.get(name)
    if v in (None, ""):
        return None
    return v.lower() in ("1", "true", "yes")


def qp_date(request, name, default=None):
    v = request.query_params.get(name)
    if not v:
        return default
    try:
        return date.fromisoformat(v)
    except ValueError:
        raise exceptions.ValidationError({name: "Use YYYY-MM-DD."})


def not_found(row, what="Record"):
    if not row:
        raise exceptions.NotFound(f"{what} not found.")
    return row


def _clean(v):
    if isinstance(v, Decimal):
        return str(v)
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return v if isinstance(v, (str, int, float, bool, type(None), list, dict)) else str(v)


def audit(request, action, entity, entity_id, area_id=None, changes=None):
    db.execute("audit.insert_audit", user_id=request.user.id if request.user else None, action=action,
               entity=entity, entity_id=str(entity_id or ""), area_id=area_id,
               changes={k: _clean(v) for k, v in (changes or {}).items()}, ip=client_ip(request))


def master_area_id():
    """The hidden 'area' that holds master (central warehouse) stock."""
    return db.scalar("warehouse.master_area_id")
