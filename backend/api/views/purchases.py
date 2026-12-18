from decimal import Decimal

from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import require
from ..common import audit, list_page, master_area_id, not_found, q2, qp_bool, qp_date, qp_int, qp_str


class PurchaseItemSerializer(serializers.Serializer):
    product_id = serializers.IntegerField()
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    buying_rate = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0)
    discount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    tax_percent = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=0, max_value=100, default=0)
    description = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    batch_number = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    expiry_date = serializers.DateField(required=False, allow_null=True, default=None)


class PurchaseSerializer(serializers.Serializer):
    purchase_date = serializers.DateField(default=timezone.localdate)
    distributor_id = serializers.IntegerField()
    bill_number = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    amount_paid = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    payment_mode = serializers.ChoiceField(["CASH", "UPI", "BANK"], default="BANK")   # how the amount paid now was paid
    notes = serializers.CharField(required=False, allow_blank=True, default="")
    add_to_stock = serializers.BooleanField(default=True)   # the "Add to stock" checkbox
    items = PurchaseItemSerializer(many=True, allow_empty=False)


def line_amounts(it):
    gross = q2(it["quantity"] * it["buying_rate"])
    disc = q2(it["discount"])
    if disc > gross:
        raise exceptions.ValidationError({"items": "Discount can't be more than the line amount."})
    tax = q2((gross - disc) * it["tax_percent"] / 100)
    return gross, disc, tax, gross - disc + tax


def purchase_detail(request, pk):
    p = not_found(db.one("purchases.get_purchase", id=pk, area_ids=[master_area_id()]), "Purchase")
    p["items"] = db.all("purchases.get_purchase_items", purchase_id=pk)
    p["payments"] = db.all("purchases.list_purchase_payments", purchase_id=pk)
    return p


def save_items(head_id, d):
    """Insert the lines and return (sub, discount, tax, grand). Totals are always computed on the server."""
    sub = disc = tax = Decimal("0")
    for it in d["items"]:
        g, dc, t, total = line_amounts(it)
        sub, disc, tax = sub + g, disc + dc, tax + t
        db.execute("purchases.insert_purchase_item", purchase_id=head_id, line_total=total, **it)
    return sub, disc, tax, sub - disc + tax


def check_supplier(distributor_id):
    dist = not_found(db.one("masters.get_distributor", id=distributor_id), "Supplier")
    if not dist["is_active"]:
        raise exceptions.ValidationError({"distributor_id": "This supplier is inactive."})


def check_products(items):
    for it in items:
        pr = not_found(db.one("masters.get_product", id=it["product_id"]), "Product")
        if not pr["is_active"]:
            raise exceptions.ValidationError({"items": f"{pr['name']} is inactive."})


class PurchaseListView(APIView):
    def get(self, request):
        require(request, "purchases", "view")
        return list_page(request, "purchases.list_purchases", area_ids=[master_area_id()],
                         q=qp_str(request, "search"), distributor_id=qp_int(request, "distributor"),
                         stock_posted=qp_bool(request, "stock_posted"), payment_status=qp_str(request, "payment_status"),
                         supplier_type=qp_str(request, "supplier_type"),
                         date_from=qp_date(request, "date_from"), date_to=qp_date(request, "date_to"))

    def post(self, request):
        require(request, "purchases", "create")
        s = PurchaseSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        d["area_id"] = master_area_id()   # purchases always land in master stock; areas get stock by dispatch
        if d["purchase_date"] > timezone.localdate():
            raise exceptions.ValidationError({"purchase_date": "Can't be in the future."})
        check_supplier(d["distributor_id"])
        check_products(d["items"])

        head = db.one("purchases.insert_purchase", purchase_date=d["purchase_date"], area_id=d["area_id"],
                      distributor_id=d["distributor_id"], bill_number=d["bill_number"],
                      amount_paid=d["amount_paid"], notes=d["notes"], add_to_stock=d["add_to_stock"],
                      user_id=request.user.id)
        sub, disc, tax, grand = save_items(head["id"], d)
        if d["amount_paid"] > grand:
            raise exceptions.ValidationError({"amount_paid": f"Can't be more than the bill total ₹{grand}."})
        db.execute("purchases.update_purchase_totals", id=head["id"], sub_total=sub, discount_total=disc,
                   tax_total=tax, grand_total=grand)
        if d["amount_paid"] > 0:   # amount_paid is the sum of the payment rows, so the first payment is a row too
            db.execute("purchases.insert_purchase_payment", purchase_id=head["id"], payment_date=d["purchase_date"],
                       amount=d["amount_paid"], mode=d["payment_mode"], remarks="Paid with the bill", user_id=request.user.id)

        if d["add_to_stock"]:
            db.all("purchases.post_purchase_items_to_stock", id=head["id"], user_id=request.user.id)
            db.execute("purchases.mark_purchase_posted", id=head["id"])
        audit(request, "CREATE", "purchase", head["id"], d["area_id"],
              {"number": head["purchase_number"], "grand_total": grand, "add_to_stock": d["add_to_stock"]})
        return Response(purchase_detail(request, head["id"]), status=201)


class PurchaseDetailView(APIView):
    def get(self, request, pk):
        require(request, "purchases", "view")
        return Response(purchase_detail(request, pk))

    def put(self, request, pk):
        """Edit a purchase that is not in stock yet (once posted, stock and cost depend on it: use a stock adjustment).
        Supplier payments already recorded are kept."""
        require(request, "purchases", "edit")
        purchase_detail(request, pk)
        locked = not_found(db.one("purchases.lock_purchase", id=pk), "Purchase")
        if locked["stock_posted"]:
            raise exceptions.ValidationError("This purchase is already in stock and can't be edited. "
                                             "Use a stock adjustment instead.")
        s = PurchaseSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        if d["purchase_date"] > timezone.localdate():
            raise exceptions.ValidationError({"purchase_date": "Can't be in the future."})
        check_supplier(d["distributor_id"])
        check_products(d["items"])
        db.execute("purchases.delete_purchase_items", purchase_id=pk)
        sub, disc, tax, grand = save_items(pk, d)
        paid = db.scalar("purchases.paid_so_far", id=pk)
        if paid > grand:
            raise exceptions.ValidationError(f"₹{paid} is already paid to the supplier, which is more than the new bill total ₹{grand}.")
        db.execute("purchases.update_purchase_head", id=pk, purchase_date=d["purchase_date"],
                   distributor_id=d["distributor_id"], bill_number=d["bill_number"], notes=d["notes"],
                   add_to_stock=d["add_to_stock"])
        db.execute("purchases.update_purchase_totals", id=pk, sub_total=sub, discount_total=disc, tax_total=tax,
                   grand_total=grand)
        if d["add_to_stock"]:
            db.all("purchases.post_purchase_items_to_stock", id=pk, user_id=request.user.id)
            db.execute("purchases.mark_purchase_posted", id=pk)
        audit(request, "UPDATE", "purchase", pk, locked["area_id"], {"grand_total": grand, "add_to_stock": d["add_to_stock"]})
        return Response(purchase_detail(request, pk))

    def delete(self, request, pk):
        """Only purchases not yet added to stock (and with no supplier payment) can be deleted (soft delete)."""
        require(request, "purchases", "delete")
        p = purchase_detail(request, pk)
        if not db.one("purchases.soft_delete_purchase", id=pk):
            raise exceptions.ValidationError("This purchase is already in stock or has supplier payments, so it can't be "
                                             "deleted. Use a stock adjustment instead.")
        audit(request, "DELETE", "purchase", pk, p["area_id"])
        return Response(status=204)


class PurchasePostToStockView(APIView):
    """For purchases saved with the checkbox off: add them to stock later (only once)."""

    def post(self, request, pk):
        require(request, "purchases", "create")
        purchase_detail(request, pk)
        locked = not_found(db.one("purchases.lock_purchase", id=pk), "Purchase")
        if locked["stock_posted"]:
            raise exceptions.ValidationError("This purchase has already been added to stock.")
        db.all("purchases.post_purchase_items_to_stock", id=pk, user_id=request.user.id)
        db.execute("purchases.mark_purchase_posted", id=pk)
        audit(request, "UPDATE", "purchase", pk, locked["area_id"], {"stock_posted": [False, True]})
        return Response(purchase_detail(request, pk))


class PurchasePaymentSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    mode = serializers.ChoiceField(["CASH", "UPI", "BANK"], default="BANK")
    payment_date = serializers.DateField(default=timezone.localdate)
    remarks = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class PurchasePaymentView(APIView):
    """Pay a supplier (part or all of what is still due on a bill)."""

    def post(self, request, pk):
        require(request, "purchases", "edit")
        p = purchase_detail(request, pk)
        s = PurchasePaymentSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        not_found(db.one("purchases.lock_purchase", id=pk), "Purchase")
        due = p["grand_total"] - db.scalar("purchases.paid_so_far", id=pk)
        if d["amount"] > due:
            raise exceptions.ValidationError({"amount": f"Only ₹{due} is still due on this bill."})
        if d["payment_date"] > timezone.localdate():
            raise exceptions.ValidationError({"payment_date": "Can't be in the future."})
        db.execute("purchases.insert_purchase_payment", purchase_id=pk, payment_date=d["payment_date"],
                   amount=d["amount"], mode=d["mode"], remarks=d["remarks"], user_id=request.user.id)
        db.one("purchases.set_purchase_paid", id=pk)
        audit(request, "CREATE", "purchase_payment", pk, p["area_id"], d)
        return Response(purchase_detail(request, pk), status=201)
