import csv
import io
from datetime import date, timedelta

from django.http import HttpResponse
from rest_framework import exceptions
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import require, scoped_area_ids
from ..common import list_page, qp_date, qp_int, qp_str


def date_range(request):
    """?range=today|week|month|year or ?date_from=&date_to= (max 366 days)."""
    today = date.today()
    preset = request.query_params.get("range", "month")
    start = {"today": today, "week": today - timedelta(days=today.weekday()),
             "month": today.replace(day=1), "year": today.replace(month=1, day=1)}.get(preset, today.replace(day=1))
    d_from = qp_date(request, "date_from", start)
    d_to = qp_date(request, "date_to", today)
    if d_from > d_to:
        raise exceptions.ValidationError({"date_from": "Must be on or before date_to."})
    if (d_to - d_from).days > 366:
        raise exceptions.ValidationError({"date_to": "Choose a range of one year or less."})
    return d_from, d_to


def _params(request):
    require(request, "dashboard", "view")
    d_from, d_to = date_range(request)
    return {"area_ids": scoped_area_ids(request), "date_from": d_from, "date_to": d_to,
            "include_hq": request.user.is_admin and request.query_params.get("area") in (None, "", "all")}   # head-office expenses: admin, all-areas view


class DashboardView(APIView):
    """Everything the dashboard page needs in one call."""

    def get(self, request):
        p = _params(request)
        summary = db.one("dashboard.summary", **p)
        if not request.user.can("expenses", "view"):   # expenses include salaries: only for people who may see them
            for k in ("expenses", "salary_expense", "profit_before_expenses"):
                summary[k] = None
        return Response({
            "filters": {"date_from": p["date_from"], "date_to": p["date_to"], "area_ids": p["area_ids"]},
            "summary": summary,
            "sales_trend": db.all("dashboard.sales_trend", **p),
            "area_wise": db.all("dashboard.area_wise", **p),
            "top_products": db.all("dashboard.top_products", **p, limit=10),
            "purchase_vs_sales": db.all("dashboard.purchase_vs_sales_monthly", **p),
            "salesperson_wise": db.all("dashboard.salesperson_wise", **p),
            "channel_wise": db.all("dashboard.channel_wise", **p),
        })


class ProfitLossView(APIView):
    """Profit & loss statement for a date range: revenue → gross profit → expenses (salaries, rent, ...) → net profit."""

    def get(self, request):
        p = _params(request)
        require(request, "expenses", "view")   # the statement lists every expense line, salaries included
        summary = db.one("dashboard.summary", **p)
        return Response({"filters": {"date_from": p["date_from"], "date_to": p["date_to"]}, "summary": summary,
                         "expenses_by_category": db.all("dashboard.expenses_by_category", **p)})


REPORTS = {
    "area-wise": "dashboard.area_wise",
    "top-products": "dashboard.top_products",
    "sales-trend": "dashboard.sales_trend",
    "salesperson-wise": "dashboard.salesperson_wise",
    "purchase-vs-sales": "dashboard.purchase_vs_sales_monthly",
    "channel-wise": "dashboard.channel_wise",
}


class ReportView(APIView):
    """GET /reports/<name>?export=csv → downloadable CSV (opens in Excel)."""

    def get(self, request, name):
        if name not in REPORTS:
            raise exceptions.NotFound("Unknown report.")
        p = _params(request)
        rows = db.all(REPORTS[name], **p, **({"limit": 100} if name == "top-products" else {}))
        if request.query_params.get("export") != "csv":
            return Response(rows)
        buf = io.StringIO()
        buf.write("﻿")  # BOM so Excel shows ₹ and Hindi text correctly
        if rows:
            w = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
            w.writeheader()
            for r in rows:
                # neutralise spreadsheet formula injection
                w.writerow({k: ("'" + v if isinstance(v, str) and v[:1] in "=+-@" else v) for k, v in r.items()})
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="{name}_{p["date_from"]}_{p["date_to"]}.csv"'
        return resp


class AuditLogView(APIView):
    def get(self, request):
        require(request, "audit", "view")
        return list_page(request, "audit.list_audit", entity=qp_str(request, "entity"),
                         entity_id=qp_str(request, "entity_id"), user_id=qp_int(request, "user"),
                         action=qp_str(request, "action"), date_from=qp_date(request, "date_from"),
                         date_to=qp_date(request, "date_to"))


class HealthView(APIView):
    authentication_classes = []
    permission_classes = []

    def get(self, request):
        db.scalar("system.ping")
        return Response({"status": "ok", "schema": db.one("system.last_migration")})


class StockCheckView(APIView):
    """Admin health check: stock balances that don't match their movement ledger (should be empty)."""

    def get(self, request):
        require(request, "audit", "view")
        return Response(db.all("inventory.stock_reconciliation_errors"))
