"""Selling channels: door to door, wholesale, online. Each has its own rate and minimum order quantity (MOQ) per product.

  GET  /channels                       the three channels and their rules (min bill value, udhar allowed, active)
  PUT  /channels/<code>                change those rules
  GET  /channel-rates                  every product with its three rates and MOQs side by side
  PUT  /channel-rates/<product_id>     set / clear the rate + MOQ of one product in any of the channels
  GET  /sales/catalog                  what can be billed now in a stock area for a channel (price, MOQ, stock)
"""
from decimal import Decimal

from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require
from ..common import audit, list_page, master_area_id, not_found, qp_bool, qp_str

CHANNELS = ["DOOR_TO_DOOR", "WHOLESALE", "ONLINE"]


def channel_code(value):
    if value not in CHANNELS:
        raise exceptions.ValidationError({"channel": f"Must be one of {', '.join(CHANNELS)}."})
    return value


class ChannelListView(APIView):
    def get(self, request):
        # anyone who can bill needs to see the channel rules
        if not (request.user.can("sales", "view") or request.user.can("rates", "view")):
            require(request, "sales", "view")
        return Response(db.all("channels.list_channels"))


class ChannelSerializer(serializers.Serializer):
    min_order_value = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    allow_udhar = serializers.BooleanField(default=True)
    is_active = serializers.BooleanField(default=True)


class ChannelDetailView(APIView):
    def put(self, request, code):
        require(request, "rates", "edit")
        channel_code(code)
        s = ChannelSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        if code == "DOOR_TO_DOOR" and not s.validated_data["is_active"]:
            raise exceptions.ValidationError({"is_active": "Door to door is the main channel and can't be switched off."})
        row = db.one("channels.update_channel", code=code, **s.validated_data)
        audit(request, "UPDATE", "sales_channel", code, changes=s.validated_data)
        return Response(row)


class ChannelRateListView(APIView):
    def get(self, request):
        require(request, "rates", "view")
        return list_page(request, "channels.list_channel_rates", q=qp_str(request, "search"), kind=qp_str(request, "kind"),
                         missing_only=bool(qp_bool(request, "missing")))


class ChannelRateItemSerializer(serializers.Serializer):
    sell_rate = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"), allow_null=True)
    min_qty = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"), default=1)


class ChannelRateDetailView(APIView):
    """PUT {"WHOLESALE": {"sell_rate": 900, "min_qty": 10}, "ONLINE": {"sell_rate": 1100, "min_qty": 1}, "DOOR_TO_DOOR": null}
    Channels not mentioned are left alone; a null (or sell_rate null) removes that channel's rate."""

    def put(self, request, product_id):
        require(request, "rates", "edit")
        product = not_found(db.one("masters.get_product", id=product_id), "Product")
        body = request.data if isinstance(request.data, dict) else {}
        unknown = set(body) - set(CHANNELS)
        if unknown:
            raise exceptions.ValidationError(f"Unknown channel: {', '.join(sorted(unknown))}.")
        if not body:
            raise exceptions.ValidationError("Send at least one channel.")
        changes = {}
        for ch, val in body.items():
            if val is None:
                db.execute("channels.delete_channel_rate", product_id=product_id, channel=ch)
                changes[ch] = None
                continue
            s = ChannelRateItemSerializer(data=val)
            s.is_valid(raise_exception=True)
            d = s.validated_data
            if d["sell_rate"] is None:
                db.execute("channels.delete_channel_rate", product_id=product_id, channel=ch)
                changes[ch] = None
            else:
                db.one("channels.upsert_channel_rate", product_id=product_id, channel=ch, sell_rate=d["sell_rate"],
                       min_qty=d["min_qty"], user_id=request.user.id)
                changes[ch] = {"sell_rate": d["sell_rate"], "min_qty": d["min_qty"]}
        audit(request, "UPDATE", "channel_rates", product_id, changes={"product": product["name"], **changes})
        out = db.all("channels.list_channel_rates", q=product["sku"], kind=None, missing_only=False, limit=5, offset=0)
        row = next((r for r in out if r["product_id"] == product_id), None)
        if row:
            row.pop("total_count", None)
        return Response(row)


class SalesCatalogView(APIView):
    """The billing screen's product list: in-stock items with this channel's price and MOQ.
    ?channel=&area=<area id>&source=area|master&search="""

    def get(self, request):
        require(request, "sales", "create")
        channel = channel_code(qp_str(request, "channel") or "DOOR_TO_DOOR")
        if not qp_str(request, "area"):
            raise exceptions.ValidationError({"area": "Choose the area."})
        area = check_area(request, qp_str(request, "area"))
        if qp_str(request, "source") == "master":
            if not request.user.can("master_stock", "edit"):
                raise exceptions.PermissionDenied("Your role can't sell from master stock.")
            if channel == "DOOR_TO_DOOR":
                raise exceptions.ValidationError("Master stock is for wholesale and online orders only.")
            area = master_area_id()
        return Response(db.all("channels.sales_catalog", channel=channel, area_id=area, q=qp_str(request, "search")))
