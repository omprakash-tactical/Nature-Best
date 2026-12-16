"""Master stock → packing → dispatch to areas.  (Purchases land in master stock: see purchases.py.)"""
from decimal import Decimal

from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require, scoped_area_ids
from ..common import audit, list_page, master_area_id, not_found, q2, qp_bool, qp_date, qp_int, qp_str


def not_future(d, field="date"):
    if d > timezone.localdate():
        raise exceptions.ValidationError({field: "Can't be in the future."})


class MasterStockListView(APIView):
    """Everything in the central warehouse: bulk (kg) and packed goods waiting for dispatch."""

    def get(self, request):
        require(request, "master_stock", "view")
        return list_page(request, "inventory.list_stock", area_ids=[master_area_id()], q=qp_str(request, "search"),
                         product_id=qp_int(request, "product"), low_only=bool(qp_bool(request, "low")),
                         in_stock_only=bool(qp_bool(request, "in_stock")))


class MasterMovementListView(APIView):
    def get(self, request):
        require(request, "master_stock", "view")
        return list_page(request, "inventory.list_movements", area_ids=[master_area_id()],
                         product_id=qp_int(request, "product"), movement_type=qp_str(request, "type"),
                         date_from=qp_date(request, "date_from"), date_to=qp_date(request, "date_to"))


# ---------------------------------------------------------------- packing

class PackingSerializer(serializers.Serializer):
    run_date = serializers.DateField(default=timezone.localdate)
    pack_product_id = serializers.IntegerField()
    packs = serializers.IntegerField(min_value=1, max_value=1000000)
    wastage_kg = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=0, default=0)
    material_cost_per_pack = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    notes = serializers.CharField(required=False, allow_blank=True, default="")


class PackingOptionsView(APIView):
    """Pack products with the bulk product each is made from, and how much bulk is in master stock."""

    def get(self, request):
        require(request, "packing", "view")
        return Response(db.all("warehouse.list_packable"))


class PackingListView(APIView):
    def get(self, request):
        require(request, "packing", "view")
        return list_page(request, "warehouse.list_packing_runs", product_id=qp_int(request, "product"),
                         date_from=qp_date(request, "date_from"), date_to=qp_date(request, "date_to"))

    def post(self, request):
        """Bulk out of master stock, packs in. Pack cost = bulk cost (+ wastage) + pouch / branding cost."""
        require(request, "packing", "create")
        s = PackingSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        not_future(d["run_date"], "run_date")
        pack = not_found(db.one("masters.get_product", id=d["pack_product_id"]), "Pack product")
        if pack["parent_product_id"] is None:
            raise exceptions.ValidationError({"pack_product_id": "This product isn't a pack of another product. "
                                                                 "Set its bulk product in Products first."})
        if not pack["is_active"]:
            raise exceptions.ValidationError({"pack_product_id": "This pack product is inactive."})
        source = db.one("masters.get_product", id=pack["parent_product_id"])
        master = master_area_id()
        kg_packed = d["packs"] * pack["pack_weight"]
        kg_used = kg_packed + d["wastage_kg"]
        bulk = db.one("inventory.get_stock_for_product", product_id=source["id"], area_id=master)
        if not bulk or bulk["quantity"] < kg_used:
            have = bulk["quantity"] if bulk else 0
            raise exceptions.ValidationError(f"Not enough {source['name']} in master stock: have {have.normalize()} kg, "
                                             f"this run needs {kg_used.normalize()} kg.")
        bulk_cost = bulk["buying_rate"]
        pack_cost = q2((kg_used * bulk_cost + d["packs"] * d["material_cost_per_pack"]) / d["packs"])
        run = db.one("warehouse.insert_packing_run", run_date=d["run_date"], source_product_id=source["id"],
                     pack_product_id=pack["id"], packs=d["packs"], kg_packed=kg_packed, wastage_kg=d["wastage_kg"],
                     material_cost_per_pack=d["material_cost_per_pack"], bulk_unit_cost=bulk_cost,
                     pack_unit_cost=pack_cost, notes=d["notes"], user_id=request.user.id)
        db.one("inventory.post_movement", product_id=source["id"], area_id=master, qty=-kg_used,
               movement_type="PACK_OUT", date=d["run_date"], user_id=request.user.id, unit_cost=None,
               reason=f"Packing {run['run_number']}", ref_type="packing", ref_id=run["id"], bypass_lock=True)
        db.one("inventory.post_movement", product_id=pack["id"], area_id=master, qty=d["packs"],
               movement_type="PACK_IN", date=d["run_date"], user_id=request.user.id, unit_cost=pack_cost,
               reason=f"Packing {run['run_number']}", ref_type="packing", ref_id=run["id"], bypass_lock=True)
        audit(request, "CREATE", "packing_run", run["id"],
              changes={"number": run["run_number"], "pack": pack["name"], "packs": d["packs"], "kg_used": kg_used,
                       "pack_unit_cost": pack_cost})
        return Response({"id": run["id"], "run_number": run["run_number"], "packs": d["packs"],
                         "kg_used": kg_used, "pack_unit_cost": pack_cost}, status=201)


# ---------------------------------------------------------------- dispatch to areas

class DispatchItemSerializer(serializers.Serializer):
    product_id = serializers.IntegerField()
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))


class DispatchSerializer(serializers.Serializer):
    dispatch_date = serializers.DateField(default=timezone.localdate)
    area_id = serializers.IntegerField()
    notes = serializers.CharField(required=False, allow_blank=True, default="")
    items = DispatchItemSerializer(many=True, allow_empty=False)

    def validate_items(self, items):
        ids = [i["product_id"] for i in items]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("Each product can appear only once per dispatch.")
        return items


def dispatch_detail(request, pk):
    d = not_found(db.one("warehouse.get_dispatch", id=pk, area_ids=request.user.area_ids), "Dispatch")
    d["items"] = db.all("warehouse.get_dispatch_items", dispatch_id=pk)
    return d


class DispatchListView(APIView):
    def get(self, request):
        require(request, "dispatch", "view")
        return list_page(request, "warehouse.list_dispatches", area_ids=scoped_area_ids(request),
                         date_from=qp_date(request, "date_from"), date_to=qp_date(request, "date_to"))

    def post(self, request):
        """Supervisor sends stock from master to an area: master goes down, the area's stock goes up, same cost."""
        require(request, "dispatch", "create")
        s = DispatchSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        area_id = check_area(request, d["area_id"])
        not_future(d["dispatch_date"], "dispatch_date")
        master = master_area_id()
        head = db.one("warehouse.insert_dispatch", dispatch_date=d["dispatch_date"], area_id=area_id,
                      notes=d["notes"], user_id=request.user.id)
        total = Decimal("0")
        for it in d["items"]:
            product = not_found(db.one("masters.get_product", id=it["product_id"]), "Product")
            if not product["is_active"]:
                raise exceptions.ValidationError(f"{product['name']} is inactive.")
            out = db.one("inventory.post_movement", product_id=it["product_id"], area_id=master, qty=-it["quantity"],
                         movement_type="TRANSFER_OUT", date=d["dispatch_date"], user_id=request.user.id,
                         unit_cost=None, reason=f"Dispatch {head['dispatch_number']}", ref_type="dispatch",
                         ref_id=head["id"], bypass_lock=True)
            db.one("inventory.post_movement", product_id=it["product_id"], area_id=area_id, qty=it["quantity"],
                   movement_type="TRANSFER_IN", date=d["dispatch_date"], user_id=request.user.id,
                   unit_cost=out["unit_cost"], reason=f"Dispatch {head['dispatch_number']}", ref_type="dispatch",
                   ref_id=head["id"], bypass_lock=False)
            db.execute("warehouse.insert_dispatch_item", dispatch_id=head["id"], product_id=it["product_id"],
                       quantity=it["quantity"], unit_cost=out["unit_cost"])
            db.execute("warehouse.apply_rate_card", product_id=it["product_id"], area_id=area_id)
            total += q2(it["quantity"] * out["unit_cost"])
        db.execute("warehouse.set_dispatch_total", id=head["id"], total=total)
        audit(request, "CREATE", "dispatch", head["id"], area_id,
              {"number": head["dispatch_number"], "items": len(d["items"]), "total_cost": total})
        return Response(dispatch_detail(request, head["id"]), status=201)


class DispatchDetailView(APIView):
    def get(self, request, pk):
        require(request, "dispatch", "view")
        return Response(dispatch_detail(request, pk))
