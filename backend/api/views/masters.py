from decimal import Decimal
from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require, scoped_area_ids
from ..common import audit, list_page, not_found, qp_bool, qp_int, qp_str

PHONE = r"^[0-9+\- ]{6,15}$"


def _choice(request, name, allowed):
    v = qp_str(request, name)
    if v is not None and v not in allowed:
        raise exceptions.ValidationError({name: f"Must be one of {', '.join(allowed)}."})
    return v


def _delete(row, what):
    if not row:
        raise exceptions.NotFound(f"{what} not found.")


# ---------------- Distributors ----------------

class SupplierPayablesView(APIView):
    """What we still owe each supplier (bills not fully paid)."""

    def get(self, request):
        require(request, "purchases", "view")
        rows = db.all("masters.supplier_payables")
        return Response({"total_due": sum((r["due"] for r in rows), Decimal("0")), "suppliers": rows})

SUPPLIER_TYPES = ["DISTRIBUTOR", "MANUFACTURER", "SUPPLIER"]


class DistributorSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    supplier_type = serializers.ChoiceField(SUPPLIER_TYPES, default="DISTRIBUTOR")   # distributor / manufacturer / supplier
    contact_person = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    phone = serializers.RegexField(PHONE)
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    address = serializers.CharField(required=False, allow_blank=True, default="")
    gstin = serializers.RegexField(r"^([0-9A-Za-z]{15})?$", required=False, allow_blank=True, default="",
                                   error_messages={"invalid": "GSTIN must be 15 characters."})
    area_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    is_active = serializers.BooleanField(required=False, default=True)


class DistributorListView(APIView):
    def get(self, request):
        require(request, "masters", "view")
        return list_page(request, "masters.list_distributors", q=qp_str(request, "search"),
                         is_active=qp_bool(request, "is_active"), supplier_type=_choice(request, "type", SUPPLIER_TYPES))

    def post(self, request):
        require(request, "masters", "create")
        s = DistributorSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        d.pop("is_active")
        row = db.one("masters.insert_distributor", **d, user_id=request.user.id)
        audit(request, "CREATE", "distributor", row["id"], d["area_id"], d)
        return Response(row, status=201)


class DistributorDetailView(APIView):
    def get(self, request, pk):
        require(request, "masters", "view")
        return Response(not_found(db.one("masters.get_distributor", id=pk), "Distributor"))

    def put(self, request, pk):
        require(request, "masters", "edit")
        s = DistributorSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        row = not_found(db.one("masters.update_distributor", id=pk, **s.validated_data), "Distributor")
        audit(request, "UPDATE", "distributor", pk, changes=s.validated_data)
        return Response(row)

    def delete(self, request, pk):
        """Only a supplier nobody ever bought from can be deleted; otherwise untick Active."""
        require(request, "masters", "delete")
        row = db.one("masters.delete_distributor", id=pk)
        _delete(row, "Distributor")
        audit(request, "DELETE", "distributor", pk, changes={"name": row["name"]})
        return Response(status=204)


# ---------------- Customers ----------------

CUSTOMER_TYPES = ["RETAIL", "WHOLESALE"]


class CustomerSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    customer_type = serializers.ChoiceField(CUSTOMER_TYPES, default="RETAIL")   # WHOLESALE = shop / trader buying in bulk
    gstin = serializers.RegexField(r"^([0-9A-Za-z]{15})?$", required=False, allow_blank=True, default="",
                                   error_messages={"invalid": "GSTIN must be 15 characters."})
    phone = serializers.RegexField(PHONE)
    address = serializers.CharField(required=False, allow_blank=True, default="")
    area_id = serializers.IntegerField()
    credit_limit = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    opening_balance = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    is_active = serializers.BooleanField(required=False, default=True)


class CustomerListView(APIView):
    def get(self, request):
        require(request, "masters", "view")
        return list_page(request, "masters.list_customers", area_ids=scoped_area_ids(request),
                         q=qp_str(request, "search"), is_active=qp_bool(request, "is_active"),
                         customer_type=_choice(request, "type", CUSTOMER_TYPES),
                         with_udhar=bool(qp_bool(request, "with_udhar")))

    def post(self, request):
        require(request, "masters", "create")
        s = CustomerSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_area(request, d["area_id"])
        d.pop("is_active")
        row = db.one("masters.insert_customer", **d, user_id=request.user.id)
        if d["opening_balance"] > 0:
            db.execute("masters.insert_opening_balance", customer_id=row["id"], area_id=d["area_id"],
                       amount=d["opening_balance"], user_id=request.user.id)
        audit(request, "CREATE", "customer", row["id"], d["area_id"], d)
        return Response(db.one("masters.get_customer", id=row["id"], area_ids=request.user.area_ids), status=201)


class CustomerDetailView(APIView):
    def get(self, request, pk):
        require(request, "masters", "view")
        return Response(not_found(db.one("masters.get_customer", id=pk, area_ids=request.user.area_ids), "Customer"))

    def put(self, request, pk):
        require(request, "masters", "edit")
        before = not_found(db.one("masters.get_customer", id=pk, area_ids=request.user.area_ids), "Customer")
        s = CustomerSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_area(request, d["area_id"])
        if d["opening_balance"] != before["opening_balance"]:
            raise exceptions.ValidationError({"opening_balance": "Opening balance can't be changed after creation. "
                                                                 "Use a settlement adjustment instead."})
        if d["area_id"] != before["area_id"] and before["balance"] != 0:
            raise exceptions.ValidationError({"area_id": "Clear this customer's udhar before moving them to another area."})
        d.pop("opening_balance")
        db.one("masters.update_customer", id=pk, **d)
        audit(request, "UPDATE", "customer", pk, d["area_id"], d)
        return Response(db.one("masters.get_customer", id=pk, area_ids=request.user.area_ids))

    def delete(self, request, pk):
        """Only a customer with no bills, payments or opening balance can be deleted; otherwise untick Active."""
        require(request, "masters", "delete")
        not_found(db.one("masters.get_customer", id=pk, area_ids=request.user.area_ids), "Customer")
        row = db.one("masters.delete_customer", id=pk, area_ids=request.user.area_ids)
        _delete(row, "Customer")
        audit(request, "DELETE", "customer", pk, changes={"name": row["name"]})
        return Response(status=204)


class CustomerLedgerView(APIView):
    def get(self, request, pk):
        require(request, "udhar", "view")
        c = not_found(db.one("masters.get_customer", id=pk, area_ids=request.user.area_ids), "Customer")
        return Response({"customer": c, "entries": db.all("masters.customer_ledger", customer_id=pk),
                         "balance": c["balance"]})


# ---------------- Categories / units / products ----------------

class CategoryView(APIView):
    def get(self, request):
        require(request, "masters", "view")
        return Response(db.all("masters.list_categories"))

    def post(self, request):
        require(request, "masters", "create")
        name = (request.data.get("name") or "").strip()
        if not name:
            raise exceptions.ValidationError({"name": "Required."})
        return Response(db.one("masters.insert_category", name=name), status=201)

    def delete(self, request):
        """DELETE /categories?id=N — only a category no product uses."""
        require(request, "masters", "delete")
        cid = qp_int(request, "id")
        if not cid:
            raise exceptions.ValidationError({"id": "Required."})
        _delete(db.one("masters.delete_category", id=cid), "Category")
        return Response(status=204)


class UnitView(APIView):
    def get(self, request):
        require(request, "masters", "view")
        return Response(db.all("masters.list_units"))

    def post(self, request):
        require(request, "masters", "create")
        name, symbol = (request.data.get("name") or "").strip(), (request.data.get("symbol") or "").strip()
        if not (name and symbol):
            raise exceptions.ValidationError("name and symbol are required.")
        return Response(db.one("masters.insert_unit", name=name, symbol=symbol), status=201)


class ProductSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    sku = serializers.RegexField(r"^[A-Za-z0-9_-]{2,40}$", error_messages={"invalid": "2–40 letters, digits, _ or -"})
    category_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    unit_id = serializers.IntegerField()
    hsn_code = serializers.RegexField(r"^[0-9]{0,10}$", required=False, allow_blank=True, default="")
    reorder_level = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=0, default=0)
    is_active = serializers.BooleanField(required=False, default=True)
    # a pack product (e.g. "Almonds 250 g packet") is made from a bulk product: parent + kg of the parent per pack
    parent_product_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    pack_weight = serializers.DecimalField(max_digits=8, decimal_places=3, min_value=Decimal("0.001"),
                                           required=False, allow_null=True, default=None)

    def validate(self, d):
        if (d["parent_product_id"] is None) != (d["pack_weight"] is None):
            raise serializers.ValidationError({"pack_weight": "Enter both the bulk product and the pack weight (kg), or neither."})
        if d["parent_product_id"] is not None:
            parent = db.one("masters.get_product", id=d["parent_product_id"])
            if not parent:
                raise serializers.ValidationError({"parent_product_id": "Bulk product not found."})
            if parent["parent_product_id"] is not None:
                raise serializers.ValidationError({"parent_product_id": "Choose a bulk product, not another pack."})
            if self.context.get("product_id") and db.scalar("masters.product_has_packs", id=self.context["product_id"]):
                raise serializers.ValidationError({"parent_product_id": "Other packs are made from this product, "
                                                                        "so it can't become a pack itself."})
        return d


class ProductListView(APIView):
    def get(self, request):
        require(request, "masters", "view")
        return list_page(request, "masters.list_products", q=qp_str(request, "search"),
                         category_id=qp_int(request, "category"), is_active=qp_bool(request, "is_active"),
                         kind=qp_str(request, "kind"))

    def post(self, request):
        require(request, "masters", "create")
        s = ProductSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        d.pop("is_active")
        row = db.one("masters.insert_product", **d, user_id=request.user.id)
        audit(request, "CREATE", "product", row["id"], changes=d)
        return Response(row, status=201)


class ProductDetailView(APIView):
    def get(self, request, pk):
        require(request, "masters", "view")
        return Response(not_found(db.one("masters.get_product", id=pk), "Product"))

    def put(self, request, pk):
        require(request, "masters", "edit")
        s = ProductSerializer(data=request.data, context={"product_id": pk})
        s.is_valid(raise_exception=True)
        if s.validated_data["parent_product_id"] == pk:
            raise exceptions.ValidationError({"parent_product_id": "A product can't be its own bulk product."})
        row = not_found(db.one("masters.update_product", id=pk, **s.validated_data), "Product")
        audit(request, "UPDATE", "product", pk, changes=s.validated_data)
        return Response(row)

    def delete(self, request, pk):
        """Only a product with no purchases, stock history or sales can be deleted; otherwise untick Active."""
        require(request, "masters", "delete")
        row = db.one("masters.delete_product", id=pk)
        _delete(row, "Product")
        audit(request, "DELETE", "product", pk, changes={"name": row["name"]})
        return Response(status=204)
