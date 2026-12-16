from django.conf import settings
from django.contrib.auth import password_validation
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import exceptions, serializers, status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .. import db
from ..auth import (client_ip, decode, hash_password, issue_tokens, load_user, require, scoped_area_ids,
                    verify_password)
from ..common import audit, list_page, not_found, qp_bool, qp_int, qp_str


def validate_new_password(pwd, username="", full_name=""):
    try:
        password_validation.validate_password(pwd)
    except DjangoValidationError as e:
        raise exceptions.ValidationError({"password": list(e.messages)})
    low = pwd.lower()
    if username and username.lower() in low:
        raise exceptions.ValidationError({"password": ["Password must not contain the username."]})


# ---------------- Auth ----------------

class LoginSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    password = serializers.CharField(max_length=128, trim_whitespace=False)


class LoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        s = LoginSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        username, password = s.validated_data["username"], s.validated_data["password"]
        ip = client_ip(request)

        fails = db.scalar("accounts.count_recent_failed_logins", username=username,
                          minutes=settings.LOGIN_LOCKOUT_MINUTES)
        if fails >= settings.LOGIN_MAX_FAILURES:
            raise exceptions.PermissionDenied(
                f"Too many failed attempts. Try again after {settings.LOGIN_LOCKOUT_MINUTES} minutes.")

        user = db.one("accounts.get_user_for_login", username=username)
        # verify even when the user doesn't exist, so response time doesn't reveal valid usernames
        ok = verify_password(password, user["password_hash"] if user else hash_password("x-dummy-x"))
        if not (user and ok and user["is_active"]):
            db.execute("accounts.record_login_attempt", username=username, ip=ip, success=False)
            db.conn().commit()  # keep the failed attempt even though we return 401
            raise exceptions.AuthenticationFailed("Invalid username or password.")

        db.execute("accounts.record_login_attempt", username=username, ip=ip, success=True)
        db.execute("accounts.touch_last_login", id=user["id"])
        tokens = issue_tokens(user["id"], user["token_version"], user["role_code"])
        request.user = load_user(user["id"])
        audit(request, "LOGIN", "user", user["id"])
        return Response({**tokens, "user": me_payload(request.user)})


class RefreshView(APIView):
    """Refresh-token rotation: each refresh token can be used once."""
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        token = request.data.get("refresh") or ""
        payload = decode(token, "refresh")
        uid = int(payload["sub"])
        if not db.one("accounts.revoke_refresh_token", jti=payload["jti"], user_id=uid):
            # reused / revoked token → possible theft: kill every session of this user
            db.execute("accounts.revoke_all_user_tokens", user_id=uid)
            db.execute("accounts.bump_token_version", id=uid)
            db.conn().commit()
            raise exceptions.AuthenticationFailed("Session expired. Please log in again.")
        user = load_user(uid, payload.get("tv"))
        return Response(issue_tokens(user.id, payload.get("tv"), user.role_code))


class LogoutView(APIView):
    def post(self, request):
        token = request.data.get("refresh")
        if token:
            try:
                payload = decode(token, "refresh")
                if int(payload["sub"]) == request.user.id:
                    db.one("accounts.revoke_refresh_token", jti=payload["jti"], user_id=request.user.id)
            except exceptions.AuthenticationFailed:
                pass
        if request.data.get("all_devices"):
            db.execute("accounts.revoke_all_user_tokens", user_id=request.user.id)
            db.execute("accounts.bump_token_version", id=request.user.id)
        return Response(status=status.HTTP_204_NO_CONTENT)


def me_payload(u):
    areas = db.all("accounts.list_areas", all=False, area_ids=u.area_ids, q=None, is_active=True,
                   limit=1000, offset=0)
    for a in areas:
        a.pop("total_count", None)
    return {"id": u.id, "username": u.username, "full_name": u.full_name, "role": u.role_code,
            "role_name": u.role_name, "permissions": sorted(u.permissions), "areas": areas}


class MeView(APIView):
    def get(self, request):
        return Response(me_payload(request.user))


class ChangePasswordView(APIView):
    def post(self, request):
        old, new = request.data.get("old_password") or "", request.data.get("new_password") or ""
        if not verify_password(old, db.scalar("accounts.get_password_hash", id=request.user.id)):
            raise exceptions.ValidationError({"old_password": "Incorrect password."})
        validate_new_password(new, request.user.username)
        db.execute("accounts.set_password", id=request.user.id, password_hash=hash_password(new))
        db.execute("accounts.revoke_all_user_tokens", user_id=request.user.id)
        audit(request, "UPDATE", "user", request.user.id, changes={"password": "changed"})
        return Response({"detail": "Password changed. Please log in again."})


# ---------------- Areas ----------------

class AreaSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    code = serializers.RegexField(r"^[A-Za-z0-9]{2,20}$", error_messages={"invalid": "2–20 letters/digits."})
    description = serializers.CharField(required=False, allow_blank=True, default="")
    is_active = serializers.BooleanField(required=False, default=True)


class AreaListView(APIView):
    def get(self, request):
        require(request, "areas", "view")
        return list_page(request, "accounts.list_areas", all=request.user.can("areas", "edit"),
                         area_ids=request.user.area_ids, q=qp_str(request, "search"),
                         is_active=qp_bool(request, "is_active"))

    def post(self, request):
        require(request, "areas", "create")
        s = AreaSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        row = db.one("accounts.insert_area", name=d["name"], code=d["code"], description=d["description"])
        audit(request, "CREATE", "area", row["id"], row["id"], d)
        return Response(row, status=201)


class AreaDetailView(APIView):
    def get(self, request, pk):
        require(request, "areas", "view")
        if not request.user.can("areas", "edit"):
            scoped = [pk] if pk in request.user.area_ids else []
            if not scoped:
                raise exceptions.NotFound("Area not found.")
        return Response(not_found(db.one("accounts.get_area", id=pk), "Area"))

    def put(self, request, pk):
        require(request, "areas", "edit")
        s = AreaSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        row = not_found(db.one("accounts.update_area", id=pk, **s.validated_data), "Area")
        audit(request, "UPDATE", "area", pk, pk, s.validated_data)
        return Response(row)

    def delete(self, request, pk):
        require(request, "areas", "delete")
        not_found(db.one("accounts.deactivate_area", id=pk), "Area")
        audit(request, "DELETE", "area", pk, pk, {"is_active": False})
        return Response(status=204)


# ---------------- Roles & permission matrix ----------------

class RoleListView(APIView):
    def get(self, request):
        require(request, "users", "view")
        return Response(db.all("accounts.list_roles"))


class RolePermissionView(APIView):
    """POST {role_id, module, action} grants; DELETE with same body revokes."""

    def _data(self, request):
        role_id, module, action = (request.data.get(k) for k in ("role_id", "module", "action"))
        role = not_found(db.one("accounts.role_exists", id=role_id), "Role")
        if role["code"] == "ADMIN" and module == "users":
            raise exceptions.ValidationError("Admin's user-management rights can't be changed (prevents lock-out).")
        return {"role_id": role_id, "module": module, "action": action}

    def post(self, request):
        require(request, "users", "edit")
        d = self._data(request)
        db.one("accounts.add_role_permission", **d)
        audit(request, "UPDATE", "role_permission", d["role_id"], changes={"granted": f"{d['module']}.{d['action']}"})
        return Response(db.all("accounts.list_roles"), status=201)

    def delete(self, request):
        require(request, "users", "edit")
        d = self._data(request)
        db.one("accounts.remove_role_permission", **d)
        audit(request, "UPDATE", "role_permission", d["role_id"], changes={"revoked": f"{d['module']}.{d['action']}"})
        return Response(db.all("accounts.list_roles"))


# ---------------- Users ----------------

class UserSerializer(serializers.Serializer):
    username = serializers.RegexField(r"^[A-Za-z0-9_.@-]{3,150}$", required=False,
                                      error_messages={"invalid": "3+ characters: letters, digits, _ . @ -"})
    password = serializers.CharField(required=False, write_only=True, trim_whitespace=False)
    full_name = serializers.CharField(max_length=150)
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    phone = serializers.RegexField(r"^[0-9+\- ]{0,15}$", required=False, allow_blank=True, default="")
    role_id = serializers.IntegerField()
    monthly_salary = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0, required=False, default=0)
    assigned_areas = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    is_active = serializers.BooleanField(required=False, default=True)


def _check_user_payload(request, d):
    not_found(db.one("accounts.role_exists", id=d["role_id"]), "Role")
    ids = list(set(d["assigned_areas"]))
    if ids and db.scalar("accounts.count_active_areas_in", ids=ids) != len(ids):
        raise exceptions.ValidationError({"assigned_areas": "One or more areas don't exist or are inactive."})
    return ids


def _hide_salary(request, rows):
    """Salaries are visible only to people who can edit users."""
    if not request.user.can("users", "edit"):
        for r in rows:
            r.pop("monthly_salary", None)


class UserListView(APIView):
    def get(self, request):
        require(request, "users", "view")
        resp = list_page(request, "accounts.list_users", q=qp_str(request, "search"),
                         role_id=qp_int(request, "role"), area_id=qp_int(request, "area"),
                         is_active=qp_bool(request, "is_active"))
        _hide_salary(request, resp.data["results"])
        return resp

    def post(self, request):
        require(request, "users", "create")
        s = UserSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        if not d.get("username") or not d.get("password"):
            raise exceptions.ValidationError({"username": "Username and password are required."})
        validate_new_password(d["password"], d["username"], d["full_name"])
        area_ids = _check_user_payload(request, d)
        uid = db.scalar("accounts.insert_user", username=d["username"], password_hash=hash_password(d["password"]),
                        full_name=d["full_name"], email=d["email"], phone=d["phone"], role_id=d["role_id"],
                        monthly_salary=d["monthly_salary"], created_by=request.user.id)
        if area_ids:
            db.execute("accounts.add_user_areas", user_id=uid, area_ids=area_ids)
        audit(request, "CREATE", "user", uid, changes={k: v for k, v in d.items() if k != "password"})
        created = db.one("accounts.get_user", id=uid)
        _hide_salary(request, [created])
        return Response(created, status=201)


class UserDetailView(APIView):
    def get(self, request, pk):
        require(request, "users", "view")
        u = not_found(db.one("accounts.get_user", id=pk), "User")
        _hide_salary(request, [u])
        return Response(u)

    def put(self, request, pk):
        require(request, "users", "edit")
        s = UserSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        before = not_found(db.one("accounts.get_user", id=pk), "User")
        if pk == request.user.id and (d["role_id"] != before["role_id"] or not d["is_active"]):
            raise exceptions.ValidationError("You can't change your own role or deactivate yourself.")
        area_ids = _check_user_payload(request, d)
        db.one("accounts.update_user", id=pk, full_name=d["full_name"], email=d["email"], phone=d["phone"],
               role_id=d["role_id"], is_active=d["is_active"], monthly_salary=d["monthly_salary"])
        db.execute("accounts.clear_user_areas", user_id=pk)
        if area_ids:
            db.execute("accounts.add_user_areas", user_id=pk, area_ids=area_ids)
        if d.get("password"):  # admin password reset
            validate_new_password(d["password"], before["username"])
            db.execute("accounts.set_password", id=pk, password_hash=hash_password(d["password"]))
            db.execute("accounts.revoke_all_user_tokens", user_id=pk)
        after = db.one("accounts.get_user", id=pk)
        audit(request, "UPDATE", "user", pk, changes={k: [before.get(k), after.get(k)] for k in
                                                      ("full_name", "role_id", "is_active", "assigned_areas", "monthly_salary")
                                                      if before.get(k) != after.get(k)})
        return Response(after)

    def delete(self, request, pk):
        require(request, "users", "delete")
        if pk == request.user.id:
            raise exceptions.ValidationError("You can't deactivate yourself.")
        not_found(db.one("accounts.deactivate_user", id=pk), "User")
        db.execute("accounts.revoke_all_user_tokens", user_id=pk)
        audit(request, "DELETE", "user", pk, changes={"is_active": False})
        return Response(status=204)
