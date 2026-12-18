from datetime import date
from decimal import Decimal

from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require
from ..common import audit, list_page, not_found, qp_date, qp_str

CATEGORIES = ["SALARY", "RENT", "ELECTRICITY", "FUEL", "TRANSPORT", "PACKING", "MARKETING", "REPAIR",
              "INTERNET_PHONE", "OFFICE", "TEA_FOOD", "LICENCE_TAX", "OTHER", "LABOUR"]


class ExpenseSerializer(serializers.Serializer):
    expense_date = serializers.DateField()
    category = serializers.ChoiceField(choices=CATEGORIES)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    area_id = serializers.IntegerField(required=False, allow_null=True, default=None)   # null = head office
    payment_mode = serializers.ChoiceField(choices=["CASH", "UPI", "BANK"], default="CASH")
    paid_to = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    notes = serializers.CharField(required=False, allow_blank=True, default="")


def scope(request):
    """Which areas (and whether head-office rows) this request may see: ?area=<id> narrows to one area."""
    area = request.query_params.get("area")
    if area in (None, "", "all"):
        return {"area_ids": request.user.area_ids, "include_hq": request.user.is_admin}   # head office (salaries...) = admin only
    if not str(area).isdigit():
        raise exceptions.ValidationError({"area": "Invalid area."})
    return {"area_ids": [check_area(request, area)], "include_hq": False}


def filters(request):
    category = qp_str(request, "category")
    if category and category not in CATEGORIES:
        raise exceptions.ValidationError({"category": "Unknown category."})
    return {**scope(request), "date_from": qp_date(request, "date_from"), "date_to": qp_date(request, "date_to"),
            "category": category}


def visible(request, e):
    """Can the caller see / change this expense? Head-office rows (no area) are for admins."""
    if e["area_id"] is None:
        if not request.user.is_admin:
            raise exceptions.PermissionDenied("Only an admin can use head-office expenses.")
    else:
        check_area(request, e["area_id"])


def check_payload(request, d):
    if d["area_id"] is None:
        if not request.user.is_admin:
            raise exceptions.ValidationError({"area_id": "Choose an area (head-office expenses are admin-only)."})
    else:
        check_area(request, d["area_id"])
    if d["expense_date"] > date.today():
        raise exceptions.ValidationError({"expense_date": "Can't be in the future."})
    if d["category"] == "SALARY":
        raise exceptions.ValidationError({"category": "Salaries are recorded from Payroll, not here."})


class ExpenseListView(APIView):
    def get(self, request):
        require(request, "expenses", "view")
        return list_page(request, "expenses.list_expenses", q=qp_str(request, "search"), **filters(request))

    def post(self, request):
        require(request, "expenses", "create")
        s = ExpenseSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_payload(request, d)
        eid = db.scalar("expenses.insert_expense", **d, payroll_id=None, user_id=request.user.id)
        audit(request, "CREATE", "expense", eid, area_id=d["area_id"], changes=d)
        return Response(db.one("expenses.get_expense", id=eid), status=201)


class ExpenseSummaryView(APIView):
    """Totals per category for the same filters as the list (so the cards match the table)."""

    def get(self, request):
        require(request, "expenses", "view")
        rows = db.all("expenses.expense_totals", **filters(request))
        return Response({"total": sum((r["total"] for r in rows), Decimal("0")), "by_category": rows})


class ExpenseDetailView(APIView):
    def get(self, request, pk):
        require(request, "expenses", "view")
        e = not_found(db.one("expenses.get_expense", id=pk), "Expense")
        visible(request, e)
        return Response(e)

    def put(self, request, pk):
        require(request, "expenses", "edit")
        e = not_found(db.one("expenses.get_expense", id=pk), "Expense")
        visible(request, e)
        if e["payroll_id"]:
            raise exceptions.ValidationError("This is a salary payment. Change it from Payroll.")
        if e["allocated_amount"] > 0:
            raise exceptions.ValidationError(f"₹{e['allocated_amount']} of this expense was already added to product cost "
                                             f"in packing, so it can't be changed.")
        s = ExpenseSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_payload(request, d)
        db.one("expenses.update_expense", id=pk, **d, user_id=request.user.id)
        audit(request, "UPDATE", "expense", pk, area_id=d["area_id"], changes=d)
        return Response(db.one("expenses.get_expense", id=pk))

    def delete(self, request, pk):
        require(request, "expenses", "delete")
        e = not_found(db.one("expenses.get_expense", id=pk), "Expense")
        visible(request, e)
        if e["payroll_id"]:
            raise exceptions.ValidationError("This is a salary payment. It can't be deleted.")
        if e["allocated_amount"] > 0:
            raise exceptions.ValidationError(f"₹{e['allocated_amount']} of this expense was already added to product cost "
                                             f"in packing, so it can't be deleted.")
        row = db.one("expenses.delete_expense", id=pk)
        audit(request, "DELETE", "expense", pk, area_id=e["area_id"],
              changes={"category": row["category"], "amount": row["amount"]})
        return Response(status=204)
