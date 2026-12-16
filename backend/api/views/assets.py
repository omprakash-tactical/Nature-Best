import uuid
from pathlib import Path

from django.conf import settings
from django.http import FileResponse
from rest_framework import exceptions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import db
from ..auth import check_area, require, scoped_area_ids
from ..common import audit, list_page, not_found, qp_int, qp_str

STATUSES = ["ACTIVE", "IN_REPAIR", "DAMAGED", "LOST", "DISPOSED"]
UPLOAD_TYPES = {".pdf": b"%PDF", ".png": b"\x89PNG", ".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff",
                ".webp": b"RIFF"}


class AssetSerializer(serializers.Serializer):
    asset_name = serializers.CharField(max_length=150)
    asset_code = serializers.RegexField(r"^[A-Za-z0-9_/-]{2,40}$")
    category_id = serializers.IntegerField()
    area_id = serializers.IntegerField()
    purchase_date = serializers.DateField()
    purchase_cost = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    vendor = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    serial_number = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    assigned_to = serializers.IntegerField(required=False, allow_null=True, default=None)
    location = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    status = serializers.ChoiceField(STATUSES, default="ACTIVE")
    notes = serializers.CharField(required=False, allow_blank=True, default="")
    under_warranty = serializers.BooleanField(default=False)
    warranty_start_date = serializers.DateField(required=False, allow_null=True, default=None)
    warranty_end_date = serializers.DateField(required=False, allow_null=True, default=None)

    def validate(self, d):
        if d["under_warranty"] and not d["warranty_end_date"]:
            raise serializers.ValidationError({"warranty_end_date": "Required when the asset is under warranty."})
        if d["warranty_start_date"] and d["warranty_end_date"] and d["warranty_end_date"] < d["warranty_start_date"]:
            raise serializers.ValidationError({"warranty_end_date": "Must be after the start date."})
        return d


def decorate(a):
    """Adds the human-readable warranty status and whether a repair can be claimed."""
    days = a.get("warranty_days_left")
    if days is None:
        a["warranty_status"] = "No warranty"
    elif days >= 0:
        a["warranty_status"] = f"In warranty — {days} days left"
    else:
        a["warranty_status"] = f"Warranty expired on {a['warranty_end_date']:%d-%m-%Y}"
    a["repair_claimable_under_warranty"] = a["status"] in ("DAMAGED", "IN_REPAIR") and days is not None and days >= 0
    return a


class AssetCategoryView(APIView):
    def get(self, request):
        require(request, "assets", "view")
        return Response(db.all("assets.list_asset_categories"))

    def post(self, request):
        require(request, "assets", "create")
        name = (request.data.get("name") or "").strip()
        if not name:
            raise exceptions.ValidationError({"name": "Required."})
        return Response(db.one("assets.insert_asset_category", name=name), status=201)


class AssetListView(APIView):
    def get(self, request):
        require(request, "assets", "view")
        resp = list_page(request, "assets.list_assets", area_ids=scoped_area_ids(request),
                         q=qp_str(request, "search"), status=qp_str(request, "status"),
                         category_id=qp_int(request, "category"),
                         expiring_in_days=qp_int(request, "expiring_in_days"))
        resp.data["results"] = [decorate(a) for a in resp.data["results"]]
        return resp

    def post(self, request):
        require(request, "assets", "create")
        s = AssetSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_area(request, d["area_id"])
        aid = db.scalar("assets.insert_asset", **d, user_id=request.user.id)
        audit(request, "CREATE", "asset", aid, d["area_id"], d)
        return Response(decorate(db.one("assets.get_asset", id=aid, area_ids=request.user.area_ids)), status=201)


class AssetWarrantyExpiringView(APIView):
    """Alert widget: warranties ending within ?days= (default 30)."""

    def get(self, request):
        require(request, "assets", "view")
        days = qp_int(request, "days") or 30
        rows = db.all("assets.list_assets", area_ids=scoped_area_ids(request), q=None, status=None,
                      category_id=None, expiring_in_days=days, limit=200, offset=0)
        for r in rows:
            r.pop("total_count", None)
        return Response(sorted([decorate(r) for r in rows], key=lambda r: r["warranty_end_date"]))


class AssetDetailView(APIView):
    def _get(self, request, pk):
        return not_found(db.one("assets.get_asset", id=pk, area_ids=request.user.area_ids), "Asset")

    def get(self, request, pk):
        require(request, "assets", "view")
        a = decorate(self._get(request, pk))
        a["repairs"] = db.all("assets.list_asset_repairs", asset_id=pk)
        a["attachments"] = db.all("assets.list_asset_attachments", asset_id=pk)
        return Response(a)

    def put(self, request, pk):
        require(request, "assets", "edit")
        before = self._get(request, pk)
        s = AssetSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        check_area(request, d["area_id"])
        db.one("assets.update_asset", id=pk, **d)
        audit(request, "UPDATE", "asset", pk, d["area_id"],
              {k: [before.get(k), v] for k, v in d.items() if before.get(k) != v})
        return self.get(request, pk)

    def delete(self, request, pk):
        require(request, "assets", "delete")
        a = self._get(request, pk)
        db.one("assets.soft_delete_asset", id=pk)
        audit(request, "DELETE", "asset", pk, a["area_id"])
        return Response(status=204)


class AssetRepairView(APIView):
    def post(self, request, pk):
        require(request, "assets", "edit")
        asset = not_found(db.one("assets.get_asset", id=pk, area_ids=request.user.area_ids), "Asset")
        s = RepairSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        row = db.one("assets.insert_asset_repair", asset_id=pk, **s.validated_data, user_id=request.user.id)
        audit(request, "CREATE", "asset_repair", row["id"], asset["area_id"], s.validated_data)
        return Response(row, status=201)


class RepairSerializer(serializers.Serializer):
    repair_date = serializers.DateField()
    issue = serializers.CharField()
    cost = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, default=0)
    repaired_by = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    covered_by_warranty = serializers.BooleanField(default=False)


class AssetUploadView(APIView):
    """multipart: kind=BILL|WARRANTY|PHOTO, file=<pdf/jpg/png/webp, max 5 MB>. Content is sniffed, not trusted."""

    def post(self, request, pk):
        require(request, "assets", "edit")
        asset = not_found(db.one("assets.get_asset", id=pk, area_ids=request.user.area_ids), "Asset")
        kind, f = request.data.get("kind"), request.FILES.get("file")
        if kind not in ("BILL", "WARRANTY", "PHOTO") or not f:
            raise exceptions.ValidationError("Send kind (BILL/WARRANTY/PHOTO) and a file.")
        ext = Path(f.name).suffix.lower()
        if ext not in UPLOAD_TYPES:
            raise exceptions.ValidationError({"file": "Only PDF, JPG, PNG or WEBP files are allowed."})
        if f.size > settings.MAX_UPLOAD_BYTES:
            raise exceptions.ValidationError({"file": "File must be 5 MB or smaller."})
        head = f.read(8)
        f.seek(0)
        if not head.startswith(UPLOAD_TYPES[ext]):
            raise exceptions.ValidationError({"file": "File content doesn't match its type."})
        rel = Path("assets") / f"{pk}" / f"{uuid.uuid4().hex}{ext}"   # never use the client's file name on disk
        dest = settings.MEDIA_ROOT / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        with open(dest, "wb") as out:
            for chunk in f.chunks():
                out.write(chunk)
        row = db.one("assets.insert_asset_attachment", asset_id=pk, kind=kind, file_path=str(rel),
                     user_id=request.user.id)
        audit(request, "CREATE", "asset_attachment", row["id"], asset["area_id"], {"kind": kind})
        return Response(row, status=201)


class AssetAttachmentDownloadView(APIView):
    """Files are served only through this authorised endpoint (not as public media)."""

    def get(self, request, pk, att_id):
        require(request, "assets", "view")
        not_found(db.one("assets.get_asset", id=pk, area_ids=request.user.area_ids), "Asset")
        att = next((a for a in db.all("assets.list_asset_attachments", asset_id=pk) if a["id"] == att_id), None)
        not_found(att, "Attachment")
        path = (settings.MEDIA_ROOT / att["file_path"]).resolve()
        if settings.MEDIA_ROOT.resolve() not in path.parents or not path.exists():
            raise exceptions.NotFound("File missing.")
        return FileResponse(open(path, "rb"), as_attachment=True, filename=path.name)
