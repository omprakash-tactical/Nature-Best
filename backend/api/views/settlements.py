from datetime import date

from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require, scoped_area_ids
from ..common import audit, list_page, not_found, qp_date, qp_str


def detail(request, pk):
    s = not_found(db.one("settlements.get_settlement", id=pk, area_ids=request.user.area_ids), "Settlement")
    s["stock_counts"] = db.all("settlements.list_stock_counts", settlement_id=pk)
    s["adjustments"] = db.all("settlements.list_adjustments", settlement_id=pk)
    return s


def lock_draft(request, pk):
    s = not_found(db.one("settlements.lock_settlement", id=pk, area_ids=request.user.area_ids), "Settlement")
    if s["status"] != "DRAFT":
        raise exceptions.ValidationError("Only draft settlements can be changed.")
    return s


class CreateSerializer(serializers.Serializer):
    area_id = serializers.IntegerField()
    period = serializers.DateField(help_text="Any date in the month to settle")
    user_id = serializers.IntegerField(required=False, allow_null=True, default=None,
                                       help_text="Optional: settle one salesperson/driver")


class SettlementListView(APIView):
    def get(self, request):
        require(request, "settlements", "view")
        return list_page(request, "settlements.list_settlements", area_ids=scoped_area_ids(request),
                         status=qp_str(request, "status"), period=qp_date(request, "period"))

    def post(self, request):
        """Start a month-end settlement (Draft). Expected figures and physical-count rows are prefilled."""
        require(request, "settlements", "create")
        s = CreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_area(request, d["area_id"])
        period = d["period"].replace(day=1)
        if period > date.today().replace(day=1):
            raise exceptions.ValidationError({"period": "You can't settle a future month."})
        if db.scalar("settlements.is_period_locked", area_id=d["area_id"], period=period):
            raise exceptions.ValidationError("This month is already settled and locked for this area.")
        sid = db.scalar("settlements.insert_settlement", area_id=d["area_id"], period=period,
                        settlement_user_id=d["user_id"], user_id=request.user.id)
        db.execute("settlements.recompute_settlement", id=sid, actual_cash=None, remarks=None)
        if d["user_id"] is None:
            db.execute("settlements.insert_stock_counts", id=sid)
        audit(request, "CREATE", "settlement", sid, d["area_id"], {"period": period, "user_id": d["user_id"]})
        return Response(detail(request, sid), status=201)


class SettlementDetailView(APIView):
    def get(self, request, pk):
        require(request, "settlements", "view")
        return Response(detail(request, pk))

    def put(self, request, pk):
        """Enter the actual cash received and remarks; expected figures are recalculated."""
        require(request, "settlements", "edit")
        s = lock_draft(request, pk)
        actual = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0).to_internal_value(
            request.data.get("actual_cash", s["actual_cash"]))
        db.execute("settlements.recompute_settlement", id=pk, actual_cash=actual,
                   remarks=request.data.get("remarks"))
        return Response(detail(request, pk))


class SettlementStockCountView(APIView):
    """Body: [{"id": <count row id>, "actual_qty": "12"}, ...]"""

    def post(self, request, pk):
        require(request, "settlements", "edit")
        lock_draft(request, pk)
        if not isinstance(request.data, list):
            raise exceptions.ValidationError("Send a list of {id, actual_qty}.")
        f = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=0)
        for row in request.data:
            qty = f.to_internal_value(row.get("actual_qty"))
            not_found(db.one("settlements.update_stock_count", id=row.get("id"), settlement_id=pk,
                             actual_qty=qty), "Count row")
        return Response(detail(request, pk))


class AdjustmentSerializer(serializers.Serializer):
    reason = serializers.ChoiceField(["SHORTAGE", "EXCESS", "DAMAGE", "WRITE_OFF", "ROUNDING", "OTHER"])
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, help_text="Negative = loss, positive = gain")
    customer_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    note = serializers.CharField(max_length=255)

    def validate(self, d):
        if d["reason"] == "WRITE_OFF":
            if not d["customer_id"]:
                raise serializers.ValidationError({"customer_id": "Choose whose udhar is written off."})
            d["amount"] = -abs(d["amount"])
        if d["amount"] == 0:
            raise serializers.ValidationError({"amount": "Cannot be zero."})
        return d


class SettlementAdjustmentView(APIView):
    """Manual entries to close the gap: shortage, excess, damage, udhar write-off, rounding, other."""

    def post(self, request, pk):
        require(request, "settlements", "edit")
        st = lock_draft(request, pk)
        s = AdjustmentSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        if d["customer_id"]:
            c = not_found(db.one("sales.get_customer_for_sale", id=d["customer_id"]), "Customer")
            if c["area_id"] != st["area_id"]:
                raise exceptions.ValidationError({"customer_id": "Customer is from another area."})
            if abs(d["amount"]) > c["balance"]:
                raise exceptions.ValidationError({"amount": f"Write-off can't exceed the udhar balance ₹{c['balance']}."})
        db.one("settlements.insert_adjustment", settlement_id=pk, **d, user_id=request.user.id)
        audit(request, "CREATE", "settlement_adjustment", pk, st["area_id"], d)
        return Response(detail(request, pk), status=201)

    def delete(self, request, pk):
        require(request, "settlements", "edit")
        lock_draft(request, pk)
        not_found(db.one("settlements.delete_adjustment", id=request.data.get("id"), settlement_id=pk), "Adjustment")
        return Response(detail(request, pk))


class SettlementActionView(APIView):
    """POST /settlements/<id>/<action>   action = recalculate | submit | approve | unlock | relock"""

    def post(self, request, pk, action):
        if action == "recalculate":
            require(request, "settlements", "edit")
            lock_draft(request, pk)
            db.execute("settlements.recompute_settlement", id=pk, actual_cash=None, remarks=None)

        elif action == "submit":
            require(request, "settlements", "create", "edit")
            lock_draft(request, pk)
            db.execute("settlements.recompute_settlement", id=pk, actual_cash=None, remarks=None)
            db.one("settlements.submit_settlement", id=pk, user_id=request.user.id)
            audit(request, "UPDATE", "settlement", pk, changes={"status": ["DRAFT", "SUBMITTED"]})

        elif action == "approve":
            require(request, "settlements", "approve")
            s = not_found(db.one("settlements.lock_settlement", id=pk, area_ids=request.user.area_ids), "Settlement")
            if s["status"] != "SUBMITTED":
                raise exceptions.ValidationError("Only submitted settlements can be approved.")
            if s["submitted_by"] == request.user.id and not request.user.is_admin:
                raise exceptions.PermissionDenied("Someone other than the submitter must approve (maker-checker).")
            db.all("settlements.post_stock_count_differences", id=pk, user_id=request.user.id)
            db.execute("settlements.post_write_offs", id=pk, user_id=request.user.id)
            db.one("settlements.approve_settlement", id=pk, user_id=request.user.id)
            if s["user_id"] is None:
                db.execute("settlements.lock_period", area_id=s["area_id"], period=s["period"],
                           user_id=request.user.id)
            audit(request, "APPROVE", "settlement", pk, s["area_id"], {"period": s["period"]})

        elif action in ("unlock", "relock"):
            if not request.user.is_admin:
                raise exceptions.PermissionDenied("Only an Admin can lock or unlock a settled month.")
            s = not_found(db.one("settlements.get_settlement", id=pk, area_ids=request.user.area_ids), "Settlement")
            if s["status"] != "APPROVED" or s["user_id"] is not None:
                raise exceptions.ValidationError("Only approved area settlements lock a month.")
            if action == "unlock":
                reason = (request.data.get("reason") or "").strip()
                if not reason:
                    raise exceptions.ValidationError({"reason": "Give a reason for unlocking."})
                not_found(db.one("settlements.unlock_period", area_id=s["area_id"], period=s["period"],
                                 user_id=request.user.id, reason=reason), "Locked period")
                audit(request, "UNLOCK", "period", f"{s['area_id']}:{s['period']}", s["area_id"], {"reason": reason})
            else:
                db.execute("settlements.lock_period", area_id=s["area_id"], period=s["period"],
                           user_id=request.user.id)
                audit(request, "UPDATE", "period", f"{s['area_id']}:{s['period']}", s["area_id"], {"locked": True})
        else:
            raise exceptions.NotFound("Unknown action.")
        return Response(detail(request, pk))
