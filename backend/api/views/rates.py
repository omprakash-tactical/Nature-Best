from decimal import Decimal

from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import require
from ..common import audit, list_page, not_found, qp_bool, qp_int, qp_str

MONEY = dict(max_digits=14, decimal_places=2, min_value=Decimal("0"))


class RateSerializer(serializers.Serializer):
    product_id = serializers.IntegerField()
    buy_rate = serializers.DecimalField(**MONEY)
    sell_rate = serializers.DecimalField(**MONEY)
    wastage_percent = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=Decimal("0"),
                                               max_value=Decimal("100"), default=Decimal("1"))
    packing_charge = serializers.DecimalField(default=Decimal("0"), **MONEY)
    delivery_charge = serializers.DecimalField(default=Decimal("0"), **MONEY)
    notes = serializers.CharField(required=False, allow_blank=True, default="")


def rate_detail(pk):
    return not_found(db.one("rates.get_rate", id=pk), "Rate")


class RateListView(APIView):
    """Rate cards: buy rate, sell rate, wastage %, packing and delivery charge → cost, profit and margin per unit."""

    def get(self, request):
        require(request, "rates", "view")
        return list_page(request, "rates.list_rates", q=qp_str(request, "search"),
                         category_id=qp_int(request, "category"), loss_only=qp_bool(request, "loss_only"))

    def post(self, request):
        require(request, "rates", "create")
        s = RateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        product = not_found(db.one("masters.get_product", id=d["product_id"]), "Product")
        if not product["is_active"]:
            raise exceptions.ValidationError({"product_id": "This product is inactive."})
        if db.one("rates.rate_for_product", product_id=d["product_id"]):
            raise exceptions.ValidationError({"product_id": "This product already has a rate. Edit it instead."})
        row = db.one("rates.insert_rate", **d, user_id=request.user.id)
        audit(request, "CREATE", "product_rate", row["id"], changes=d)
        return Response(rate_detail(row["id"]), status=201)


class RateDetailView(APIView):
    def get(self, request, pk):
        require(request, "rates", "view")
        return Response(rate_detail(pk))

    def put(self, request, pk):
        require(request, "rates", "edit")
        current = rate_detail(pk)
        s = RateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        if d["product_id"] != current["product_id"]:
            raise exceptions.ValidationError({"product_id": "A rate card can't be moved to another product."})
        not_found(db.one("rates.update_rate", id=pk, **d, user_id=request.user.id), "Rate")
        audit(request, "UPDATE", "product_rate", pk, changes=d)
        return Response(rate_detail(pk))

    def delete(self, request, pk):
        require(request, "rates", "delete")
        row = not_found(db.one("rates.delete_rate", id=pk), "Rate")
        audit(request, "DELETE", "product_rate", pk, changes={"product_id": row["product_id"]})
        return Response(status=204)
