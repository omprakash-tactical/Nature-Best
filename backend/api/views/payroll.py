from datetime import date
from decimal import Decimal

from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import require
from ..common import audit, list_page, not_found, qp_date, qp_int, qp_str

MONEY = dict(max_digits=12, decimal_places=2, min_value=Decimal("0"))


def month_start(d):
    return d.replace(day=1)


class PeriodSerializer(serializers.Serializer):
    period = serializers.DateField()    # any date in the month


class PaySerializer(serializers.Serializer):
    paid_on = serializers.DateField(required=False)
    payment_mode = serializers.ChoiceField(choices=["CASH", "UPI", "BANK"], default="BANK")


class PayrollEditSerializer(serializers.Serializer):
    bonus = serializers.DecimalField(default=Decimal("0"), **MONEY)
    deduction = serializers.DecimalField(default=Decimal("0"), **MONEY)
    notes = serializers.CharField(required=False, allow_blank=True, default="")


def pay_one(request, pid, paid_on, mode):
    """Mark one salary paid and write the matching SALARY expense (same transaction)."""
    row = db.one("payroll.mark_paid", id=pid, paid_on=paid_on, payment_mode=mode)
    if not row:
        raise exceptions.ValidationError("Already paid (or not found).")
    p = db.one("payroll.get_payroll", id=pid)
    if p["net_pay"] > 0:
        eid = db.scalar("expenses.insert_expense", expense_date=paid_on, category="SALARY", amount=p["net_pay"],
                        area_id=None, payment_mode=mode, paid_to=p["full_name"],
                        notes=f"Salary {p['period']:%b %Y}", payroll_id=pid, user_id=request.user.id)
        audit(request, "CREATE", "expense", eid, changes={"category": "SALARY", "amount": p["net_pay"], "payroll_id": pid})
    audit(request, "PAY", "payroll", pid, changes={"user": p["username"], "period": p["period"],
                                                   "net_pay": p["net_pay"], "paid_on": paid_on, "mode": mode})
    return p


def paid_date(d):
    paid_on = d.get("paid_on") or date.today()
    if paid_on > date.today():
        raise exceptions.ValidationError({"paid_on": "Can't be in the future."})
    return paid_on


class PayrollListView(APIView):
    def get(self, request):
        require(request, "payroll", "view")
        status = qp_str(request, "status")
        if status not in (None, "PENDING", "PAID"):
            raise exceptions.ValidationError({"status": "PENDING or PAID."})
        period = qp_date(request, "period")
        return list_page(request, "payroll.list_payroll", period=period and month_start(period), status=status,
                         user_id=qp_int(request, "user"), q=qp_str(request, "search"))


class PayrollTotalsView(APIView):
    def get(self, request):
        require(request, "payroll", "view")
        period = qp_date(request, "period")
        return Response(db.one("payroll.payroll_totals", period=period and month_start(period)))


class PayrollGenerateView(APIView):
    """Create the month's payroll rows from each active employee's monthly salary (safe to run again)."""

    def post(self, request):
        require(request, "payroll", "create")
        s = PeriodSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        period = month_start(s.validated_data["period"])
        if period > month_start(date.today()):
            raise exceptions.ValidationError({"period": "Can't prepare payroll for a future month."})
        ids = db.all("payroll.generate_payroll", period=period, user_id=request.user.id)
        audit(request, "CREATE", "payroll", f"{period:%Y-%m}", changes={"period": period, "rows_added": len(ids)})
        return Response({"period": period, "added": len(ids)}, status=201)


class PayrollPayAllView(APIView):
    def post(self, request):
        require(request, "payroll", "edit")
        s = PeriodSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        pay = PaySerializer(data=request.data)
        pay.is_valid(raise_exception=True)
        paid_on = paid_date(pay.validated_data)
        period = month_start(s.validated_data["period"])
        ids = [r["id"] for r in db.all("payroll.pending_ids", period=period)]
        total = Decimal("0")
        for pid in ids:
            total += pay_one(request, pid, paid_on, pay.validated_data["payment_mode"])["net_pay"]
        return Response({"period": period, "paid": len(ids), "total": total})


class PayrollDetailView(APIView):
    def get(self, request, pk):
        require(request, "payroll", "view")
        return Response(not_found(db.one("payroll.get_payroll", id=pk), "Payroll row"))

    def put(self, request, pk):
        require(request, "payroll", "edit")
        s = PayrollEditSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        p = not_found(db.one("payroll.get_payroll", id=pk), "Payroll row")
        if p["status"] != "PENDING":
            raise exceptions.ValidationError("A paid salary can't be changed.")
        if d["deduction"] > p["base_salary"] + d["bonus"]:
            raise exceptions.ValidationError({"deduction": "Deduction is more than salary + bonus."})
        db.one("payroll.update_payroll", id=pk, **d)
        audit(request, "UPDATE", "payroll", pk, changes=d)
        return Response(db.one("payroll.get_payroll", id=pk))

    def delete(self, request, pk):
        require(request, "payroll", "delete")
        row = db.one("payroll.delete_payroll", id=pk)
        if not row:
            raise exceptions.ValidationError("Only a pending salary can be removed.")
        audit(request, "DELETE", "payroll", pk, changes={"user_id": row["user_id"], "period": row["period"]})
        return Response(status=204)


class PayrollPayView(APIView):
    def post(self, request, pk):
        require(request, "payroll", "edit")
        s = PaySerializer(data=request.data)
        s.is_valid(raise_exception=True)
        not_found(db.one("payroll.get_payroll", id=pk), "Payroll row")
        pay_one(request, pk, paid_date(s.validated_data), s.validated_data["payment_mode"])
        return Response(db.one("payroll.get_payroll", id=pk))
