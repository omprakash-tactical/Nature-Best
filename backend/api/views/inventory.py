from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require, scoped_area_ids
from ..common import audit, list_page, not_found, qp_bool, qp_date, qp_int, qp_str


class StockListView(APIView):
    def get(self, request):
        require(request, "stock", "view")
        return list_page(request, "inventory.list_stock", area_ids=scoped_area_ids(request),
                         q=qp_str(request, "search"), product_id=qp_int(request, "product"),
                         low_only=bool(qp_bool(request, "low")), in_stock_only=bool(qp_bool(request, "in_stock")))


class PricingSerializer(serializers.Serializer):
    pricing_method = serializers.ChoiceField(["FIXED", "PERCENTAGE"])
    markup_percent = serializers.DecimalField(max_digits=6, decimal_places=2, min_value=0, default=0)
    selling_rate = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)

    def validate(self, d):
        if d["pricing_method"] == "FIXED" and d["selling_rate"] <= 0:
            raise serializers.ValidationError({"selling_rate": "Enter a selling rate above 0."})
        return d


class StockDetailView(APIView):
    def get(self, request, pk):
        require(request, "stock", "view")
        return Response(not_found(db.one("inventory.get_stock", id=pk, area_ids=request.user.area_ids), "Stock"))

    def put(self, request, pk):
        """The Edit button: set a FIXED selling rate, or a PERCENTAGE markup on the buying rate."""
        require(request, "stock", "edit")
        before = not_found(db.one("inventory.get_stock", id=pk, area_ids=request.user.area_ids), "Stock")
        s = PricingSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        after = db.one("inventory.update_stock_pricing", id=pk, **s.validated_data)
        audit(request, "UPDATE", "stock_pricing", pk, before["area_id"],
              {k: [before[k], after[k]] for k in ("pricing_method", "markup_percent", "selling_rate")
               if before[k] != after[k]})
        return Response(db.one("inventory.get_stock", id=pk, area_ids=request.user.area_ids))


class ManualEntrySerializer(serializers.Serializer):
    product_id = serializers.IntegerField()
    area_id = serializers.IntegerField()
    movement_type = serializers.ChoiceField(["OPENING", "DAMAGE", "ADJUSTMENT"])
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3,
                                        help_text="OPENING/DAMAGE: positive. ADJUSTMENT: + adds, - removes.")
    unit_cost = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, required=False, allow_null=True,
                                         default=None)
    date = serializers.DateField(default=timezone.localdate)
    reason = serializers.CharField(max_length=255)

    def validate(self, d):
        if d["quantity"] == 0:
            raise serializers.ValidationError({"quantity": "Cannot be zero."})
        if d["movement_type"] in ("OPENING", "DAMAGE") and d["quantity"] < 0:
            raise serializers.ValidationError({"quantity": "Enter a positive quantity."})
        if d["movement_type"] == "OPENING" and d["unit_cost"] is None:
            raise serializers.ValidationError({"unit_cost": "Buying rate is required for opening stock."})
        if d["movement_type"] == "DAMAGE":
            d["quantity"] = -d["quantity"]
        return d


class StockManualEntryView(APIView):
    """Manual stock in/out: opening stock, damage/wastage, or a +/- correction. Reason is mandatory."""

    def post(self, request):
        require(request, "stock", "create")
        s = ManualEntrySerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_area(request, d["area_id"])
        mv = db.one("inventory.post_movement", product_id=d["product_id"], area_id=d["area_id"], qty=d["quantity"],
                    movement_type=d["movement_type"], date=d["date"], user_id=request.user.id,
                    unit_cost=d["unit_cost"], reason=d["reason"], ref_type="manual", ref_id=None, bypass_lock=False)
        audit(request, "CREATE", "stock_movement", mv["movement_id"], d["area_id"], d)
        return Response({"movement_id": mv["movement_id"], "new_quantity": mv["new_qty"]}, status=201)


class StockMovementListView(APIView):
    def get(self, request):
        require(request, "stock", "view")
        return list_page(request, "inventory.list_movements", area_ids=scoped_area_ids(request),
                         product_id=qp_int(request, "product"), movement_type=qp_str(request, "type"),
                         date_from=qp_date(request, "date_from"), date_to=qp_date(request, "date_to"))
