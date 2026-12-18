from decimal import Decimal

from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require, scoped_area_ids
from .masters import PHONE
from ..common import audit, list_page, master_area_id, not_found, q2, qp_date, qp_int, qp_str
from .channels import CHANNELS, channel_code

ZERO = Decimal("0.00")


class SaleItemSerializer(serializers.Serializer):
    product_id = serializers.IntegerField()
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    selling_rate = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, required=False,
                                            allow_null=True, default=None)  # default: rate set in Stock
    discount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)


class NewCustomerSerializer(serializers.Serializer):
    """A customer added on the spot while billing; always created in the bill's area."""
    name = serializers.CharField(max_length=150)
    phone = serializers.RegexField(PHONE)
    address = serializers.CharField(required=False, allow_blank=True, default="")


class SaleSerializer(serializers.Serializer):
    sale_date = serializers.DateField(default=timezone.localdate)
    area_id = serializers.IntegerField()
    customer_id = serializers.IntegerField(required=False, allow_null=True, default=None)  # null = walk-in
    new_customer = NewCustomerSerializer(required=False, allow_null=True, default=None)
    salesperson_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    payment_mode = serializers.ChoiceField(["CASH", "UPI", "BANK", "UDHAR", "MIXED"], default="CASH")
    paid_mode = serializers.ChoiceField(["CASH", "UPI", "BANK"], required=False, allow_null=True, default=None)  # how the paid part came in (when payment_mode is MIXED / UDHAR)
    channel = serializers.ChoiceField(CHANNELS, default="DOOR_TO_DOOR")      # DOOR_TO_DOOR | WHOLESALE | ONLINE
    order_ref = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")   # online order id / wholesale PO no.
    from_master = serializers.BooleanField(default=False)   # wholesale / online only: serve the goods from master stock
    amount_paid = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, required=False,
                                           allow_null=True, default=None)  # null = fully paid
    notes = serializers.CharField(required=False, allow_blank=True, default="")
    confirm_over_limit = serializers.BooleanField(default=False)
    items = SaleItemSerializer(many=True, allow_empty=False)

    def validate_items(self, items):
        ids = [i["product_id"] for i in items]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("Each product can appear only once per bill.")
        return items


def sale_detail(request, pk):
    s = not_found(db.one("sales.get_sale", id=pk, area_ids=request.user.area_ids), "Sale")
    s["items"] = db.all("sales.get_sale_items", sale_id=pk)
    return s


class SaleListView(APIView):
    def get(self, request):
        require(request, "sales", "view")
        return list_page(request, "sales.list_sales", area_ids=scoped_area_ids(request), q=qp_str(request, "search"),
                         customer_id=qp_int(request, "customer"), salesperson_id=qp_int(request, "salesperson"),
                         payment_mode=qp_str(request, "payment_mode"),
                         channel=channel_code(qp_str(request, "channel")) if qp_str(request, "channel") else None,
                         date_from=qp_date(request, "date_from"), date_to=qp_date(request, "date_to"))

    def post(self, request):
        """Creates a bill, deducts stock (row-locked, can't oversell) and records udhar — all in one transaction."""
        require(request, "sales", "create")
        s = SaleSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        user = request.user
        area_id = check_area(request, d["area_id"])
        if d["sale_date"] > timezone.localdate():
            raise exceptions.ValidationError({"sale_date": "Can't be in the future."})

        channel = not_found(db.one("channels.get_channel", code=d["channel"]), "Channel")
        if not channel["is_active"]:
            raise exceptions.ValidationError({"channel": f"{channel['name']} sales are switched off."})
        if d["channel"] == "ONLINE" and not d["order_ref"].strip():
            raise exceptions.ValidationError({"order_ref": "Enter the online order id."})
        stock_area = area_id
        if d["from_master"]:   # bulk deals: goods leave the master warehouse, the sale is booked to the chosen area
            if d["channel"] == "DOOR_TO_DOOR":
                raise exceptions.ValidationError({"from_master": "Door-to-door sales are served from the area's own stock."})
            if not user.can("master_stock", "edit"):
                raise exceptions.PermissionDenied("Your role can't sell from master stock.")
            stock_area = master_area_id()
            if db.scalar("settlements.is_period_locked", area_id=area_id, period=d["sale_date"]):
                raise exceptions.ValidationError("That month is settled and locked for this area.")

        customer = None
        if d["new_customer"] and d["customer_id"]:
            raise exceptions.ValidationError({"new_customer": "Choose an existing customer or add a new one, not both."})
        if d["new_customer"]:
            nc = d["new_customer"]
            twin = db.one("masters.customer_by_phone", area_id=area_id, phone=nc["phone"])
            if twin:
                raise exceptions.ValidationError({"new_customer": f"{twin['name']} is already a customer in this area with this "
                                                                  f"phone number. Select them instead."})
            ctype = "WHOLESALE" if d["channel"] == "WHOLESALE" else "RETAIL"
            created = db.one("masters.insert_customer", name=nc["name"], phone=nc["phone"], address=nc["address"],
                             area_id=area_id, credit_limit=0, opening_balance=0, customer_type=ctype, gstin="",
                             user_id=user.id)
            audit(request, "CREATE", "customer", created["id"], area_id, {**nc, "area_id": area_id, "source": "new sale"})
            d["customer_id"] = created["id"]
        if d["customer_id"]:
            customer = not_found(db.one("sales.get_customer_for_sale", id=d["customer_id"]), "Customer")
            if customer["area_id"] != area_id:
                raise exceptions.ValidationError({"customer_id": "This customer belongs to a different area."})
            if not customer["is_active"]:
                raise exceptions.ValidationError({"customer_id": "This customer is inactive."})
        if d["channel"] != "DOOR_TO_DOOR" and not customer:
            raise exceptions.ValidationError({"customer_id": f"{channel['name']} orders need a customer (no walk-in)."})
        if d["channel"] == "WHOLESALE" and customer["customer_type"] != "WHOLESALE":
            raise exceptions.ValidationError({"customer_id": f"{customer['name']} is a retail customer. Mark them as a "
                                                              f"wholesale customer in Customers first."})
        salesperson = d["salesperson_id"] or user.id
        if salesperson != user.id and not user.can("sales", "edit"):
            raise exceptions.PermissionDenied("You can only create bills in your own name.")
        can_change_rate = user.can("sales", "edit")

        head = db.one("sales.insert_sale", sale_date=d["sale_date"], area_id=area_id, customer_id=d["customer_id"],
                      salesperson_id=salesperson, payment_mode=d["payment_mode"], notes=d["notes"], user_id=user.id,
                      channel=d["channel"], order_ref=d["order_ref"].strip(), stock_area_id=stock_area)

        sub = disc = cost = ZERO
        for it in d["items"]:
            db.execute("sales.ensure_stock_row", product_id=it["product_id"], area_id=stock_area)
            st = not_found(db.one("sales.lock_stock_row", product_id=it["product_id"], area_id=stock_area), "Product")
            if not st["is_active"]:
                raise exceptions.ValidationError(f"{st['product_name']} is inactive.")
            cr = db.one("channels.get_channel_rate", product_id=it["product_id"], channel=d["channel"])
            if d["channel"] == "DOOR_TO_DOOR":   # the area's own Stock price wins; the channel rate is the fallback
                default_rate = st["selling_rate"] if st["selling_rate"] > 0 else (cr["sell_rate"] if cr else ZERO)
            else:
                default_rate = cr["sell_rate"] if cr else ZERO
            if default_rate <= 0:
                where = "in this area" if d["channel"] == "DOOR_TO_DOOR" else f"for {channel['name']} sales"
                fix = "Stock → Edit" if d["channel"] == "DOOR_TO_DOOR" else "Channel Rates"
                raise exceptions.ValidationError(f"No selling rate set for {st['product_name']} {where}. "
                                                 f"Set it from {fix} first.")
            rate = it["selling_rate"] if it["selling_rate"] is not None else default_rate
            if rate != default_rate and not can_change_rate:
                raise exceptions.PermissionDenied(f"Your role can't change the rate of {st['product_name']} "
                                                  f"(set rate ₹{default_rate}).")
            if cr and it["quantity"] < cr["min_qty"]:   # MOQ of this channel
                raise exceptions.ValidationError(f"Minimum order for {st['product_name']} in {channel['name']} sales is "
                                                 f"{cr['min_qty'].normalize()} (you entered {it['quantity'].normalize()}).")
            gross = q2(it["quantity"] * rate)
            dc = q2(it["discount"])
            if dc > gross:
                raise exceptions.ValidationError(f"Discount on {st['product_name']} is more than the line amount.")
            mv = db.one("inventory.post_movement", product_id=it["product_id"], area_id=stock_area, qty=-it["quantity"],
                        movement_type="SALE", date=d["sale_date"], user_id=user.id, unit_cost=None,
                        reason=f"Sale {head['invoice_number']}", ref_type="sale", ref_id=head["id"],
                        bypass_lock=False)
            db.execute("sales.insert_sale_item", sale_id=head["id"], product_id=it["product_id"],
                       quantity=it["quantity"], selling_rate=rate, discount=dc, line_total=gross - dc,
                       unit_cost=mv["unit_cost"])
            sub, disc, cost = sub + gross, disc + dc, cost + q2(it["quantity"] * mv["unit_cost"])

        grand = sub - disc
        paid = grand if d["amount_paid"] is None else q2(d["amount_paid"])
        if d["payment_mode"] == "UDHAR" and d["amount_paid"] is None:
            paid = ZERO
        if paid > grand:
            raise exceptions.ValidationError({"amount_paid": f"Can't be more than the bill total ₹{grand}."})
        udhar = grand - paid
        if grand < channel["min_order_value"]:
            raise exceptions.ValidationError(f"{channel['name']} orders must be at least ₹{channel['min_order_value']} "
                                             f"(this bill is ₹{grand}).")
        if udhar > 0 and not channel["allow_udhar"]:
            raise exceptions.ValidationError({"amount_paid": f"{channel['name']} orders must be paid in full (no udhar)."})

        warning = None
        if udhar > 0:
            if not customer:
                raise exceptions.ValidationError({"customer_id": "Walk-in sales must be fully paid. "
                                                                 "Select a customer to give udhar."})
            new_balance = customer["balance"] + udhar
            if customer["credit_limit"] > 0 and new_balance > customer["credit_limit"]:
                if not d["confirm_over_limit"]:
                    raise exceptions.ValidationError({
                        "code": "credit_limit_exceeded",
                        "detail": f"{customer['name']}'s udhar would become ₹{new_balance}, above the limit of "
                                  f"₹{customer['credit_limit']}. Confirm to save anyway."})
                warning = f"Udhar limit exceeded: balance is now ₹{new_balance}."
            db.execute("sales.insert_ledger_entry", customer_id=customer["id"], area_id=area_id,
                       entry_date=d["sale_date"], entry_type="SALE", debit=udhar, credit=0, ref_type="sale",
                       ref_id=head["id"], narration=f"Udhar on {head['invoice_number']}", user_id=user.id)

        # how the paid part came in: the bill's own mode when it is CASH / UPI / BANK, else the paid_mode field (default cash)
        paid_mode = None
        if paid > 0:
            paid_mode = d["payment_mode"] if d["payment_mode"] in ("CASH", "UPI", "BANK") else (d["paid_mode"] or "CASH")
        mode = paid_mode if udhar == 0 else ("UDHAR" if paid == 0 else "MIXED")
        db.execute("sales.update_sale_totals", id=head["id"], sub_total=sub, discount_total=disc, grand_total=grand,
                   amount_paid=paid, udhar_amount=udhar, cost_total=cost, payment_mode=mode, paid_mode=paid_mode)
        audit(request, "CREATE", "sale", head["id"], area_id,
              {"invoice": head["invoice_number"], "grand_total": grand, "udhar": udhar, "over_limit": bool(warning)})
        out = sale_detail(request, head["id"])
        out["warning"] = warning
        return Response(out, status=201)


class SaleDetailView(APIView):
    """GET also serves as the printable invoice data. Bills are never edited — use a return."""

    def get(self, request, pk):
        require(request, "sales", "view")
        s = sale_detail(request, pk)
        if s["customer_id"]:
            s["customer_balance"] = db.one("sales.get_customer_for_sale", id=s["customer_id"])["balance"]
        return Response(s)


# ---------------- Returns ----------------

class ReturnItemSerializer(serializers.Serializer):
    sale_item_id = serializers.IntegerField()
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))


class SaleReturnSerializer(serializers.Serializer):
    sale_id = serializers.IntegerField()
    return_date = serializers.DateField(default=timezone.localdate)
    reason = serializers.CharField(max_length=255)
    refund_paid = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, required=False,
                                           allow_null=True, default=None)  # null: walk-in → full refund, customer → 0
    items = ReturnItemSerializer(many=True, allow_empty=False)


class SaleReturnView(APIView):
    def get(self, request):
        require(request, "sales", "view")
        return list_page(request, "sales.list_sale_returns", area_ids=scoped_area_ids(request),
                         sale_id=qp_int(request, "sale"), date_from=qp_date(request, "date_from"),
                         date_to=qp_date(request, "date_to"))

    def post(self, request):
        """Puts goods back in stock (at original cost) and reduces udhar or records a cash refund."""
        require(request, "sales", "create")
        s = SaleReturnSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        sale = not_found(db.one("sales.lock_sale", id=d["sale_id"], area_ids=request.user.area_ids), "Sale")
        ret_id = db.scalar("sales.insert_sale_return", sale_id=sale["id"], area_id=sale["area_id"],
                           return_date=d["return_date"], reason=d["reason"], user_id=request.user.id)
        total = ZERO
        for it in d["items"]:
            si = not_found(db.one("sales.get_returnable_item", id=it["sale_item_id"], sale_id=sale["id"]), "Bill item")
            if it["quantity"] > si["returnable_qty"]:
                raise exceptions.ValidationError(
                    f"You can return at most {si['returnable_qty'].normalize()} of {si['product_name']}.")
            amount = q2(si["line_total"] / si["quantity"] * it["quantity"])
            db.execute("sales.insert_sale_return_item", sale_return_id=ret_id, sale_item_id=si["id"],
                       quantity=it["quantity"], amount=amount)
            db.one("inventory.post_movement", product_id=si["product_id"], area_id=sale["stock_area_id"], qty=it["quantity"],
                   movement_type="SALE_RETURN", date=d["return_date"], user_id=request.user.id,
                   unit_cost=si["unit_cost"], reason=f"Return against {sale['invoice_number']}",
                   ref_type="sale_return", ref_id=ret_id, bypass_lock=False)
            total += amount

        if d["refund_paid"] is None:
            refund = ZERO if sale["customer_id"] else total
        else:
            refund = q2(d["refund_paid"])
        if refund > total:
            raise exceptions.ValidationError({"refund_paid": f"Can't be more than the return value ₹{total}."})
        if not sale["customer_id"] and refund != total:
            raise exceptions.ValidationError({"refund_paid": "Walk-in returns must be refunded in full."})
        row = db.one("sales.update_sale_return_totals", id=ret_id, total_amount=total, refund_paid=refund)
        if sale["customer_id"] and total - refund > 0:
            db.execute("sales.insert_ledger_entry", customer_id=sale["customer_id"], area_id=sale["area_id"],
                       entry_date=d["return_date"], entry_type="RETURN", debit=0, credit=total - refund,
                       ref_type="sale_return", ref_id=ret_id, narration=f"Return against {sale['invoice_number']}",
                       user_id=request.user.id)
        audit(request, "CREATE", "sale_return", ret_id, sale["area_id"], {"sale": sale["invoice_number"],
                                                                          "total": total, "refund": refund})
        return Response(row, status=201)


# ---------------- Udhar ----------------

class PaymentSerializer(serializers.Serializer):
    customer_id = serializers.IntegerField()
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    mode = serializers.ChoiceField(["CASH", "UPI", "BANK"], default="CASH")
    payment_date = serializers.DateField(default=timezone.localdate)
    remarks = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class PaymentView(APIView):
    def get(self, request):
        require(request, "udhar", "view")
        return list_page(request, "sales.list_payments", area_ids=scoped_area_ids(request),
                         customer_id=qp_int(request, "customer"), collected_by=qp_int(request, "collected_by"),
                         date_from=qp_date(request, "date_from"), date_to=qp_date(request, "date_to"))

    def post(self, request):
        """Udhar collection (Drivers have udhar.collect)."""
        require(request, "udhar", "create", "collect")
        s = PaymentSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        c = not_found(db.one("sales.get_customer_for_sale", id=d["customer_id"]), "Customer")
        check_area(request, c["area_id"])
        if db.scalar("settlements.is_period_locked", area_id=c["area_id"], period=d["payment_date"]):
            raise exceptions.ValidationError("That month is settled and locked for this area.")
        p = db.one("sales.insert_payment", customer_id=c["id"], area_id=c["area_id"], payment_date=d["payment_date"],
                   amount=d["amount"], mode=d["mode"], user_id=request.user.id, remarks=d["remarks"])
        db.execute("sales.insert_ledger_entry", customer_id=c["id"], area_id=c["area_id"],
                   entry_date=d["payment_date"], entry_type="PAYMENT", debit=0, credit=d["amount"],
                   ref_type="payment", ref_id=p["id"], narration=f"Payment ({d['mode']})", user_id=request.user.id)
        audit(request, "CREATE", "payment", p["id"], c["area_id"], d)
        p["balance_after"] = c["balance"] - d["amount"]
        return Response(p, status=201)


class UdharReportView(APIView):
    """Outstanding udhar per customer with ageing (0–30, 31–60, 60+ days) and totals per area."""

    def get(self, request):
        require(request, "udhar", "view")
        rows = db.all("sales.udhar_ageing", area_ids=scoped_area_ids(request))
        by_area = {}
        for r in rows:
            by_area[r["area_name"]] = by_area.get(r["area_name"], ZERO) + r["balance"]
        return Response({"total": sum((r["balance"] for r in rows), ZERO), "by_area": by_area, "customers": rows})
