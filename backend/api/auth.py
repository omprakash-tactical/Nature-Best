"""JWT authentication + role/area permission checks (all backed by raw SQL)."""
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone

import jwt
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from rest_framework import exceptions
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.permissions import BasePermission

from . import db

ALGO = "HS256"


@dataclass
class AuthUser:
    id: int
    username: str
    full_name: str
    role_code: str
    role_name: str
    permissions: set = field(default_factory=set)
    area_ids: list = field(default_factory=list)
    is_authenticated: bool = True

    @property
    def pk(self):  # used by DRF's per-user throttling
        return self.id

    @property
    def is_admin(self):
        return self.role_code == "ADMIN"

    def can(self, module, *actions):
        return any(f"{module}.{a}" in self.permissions for a in actions)


def hash_password(raw):
    return make_password(raw)


def verify_password(raw, hashed):
    return check_password(raw, hashed)


# ---------- tokens ----------

def _now():
    return datetime.now(timezone.utc)


def issue_tokens(user_id, token_version, role_code):
    now = _now()
    access = jwt.encode({"sub": str(user_id), "tv": token_version, "role": role_code, "type": "access",
                         "iat": now, "exp": now + settings.ACCESS_TOKEN_LIFETIME}, settings.JWT_SECRET, ALGO)
    jti = uuid.uuid4()
    exp = now + settings.REFRESH_TOKEN_LIFETIME
    refresh = jwt.encode({"sub": str(user_id), "tv": token_version, "type": "refresh", "jti": str(jti),
                          "iat": now, "exp": exp}, settings.JWT_SECRET, ALGO)
    db.execute("accounts.insert_refresh_token", jti=jti, user_id=user_id, expires_at=exp)
    return {"access": access, "refresh": refresh,
            "access_expires_in": int(settings.ACCESS_TOKEN_LIFETIME.total_seconds())}


def decode(token, expected_type):
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[ALGO], options={"require": ["exp", "sub"]})
    except jwt.ExpiredSignatureError:
        raise exceptions.AuthenticationFailed("Token expired.", code="token_expired")
    except jwt.PyJWTError:
        raise exceptions.AuthenticationFailed("Invalid token.")
    if payload.get("type") != expected_type:
        raise exceptions.AuthenticationFailed("Wrong token type.")
    return payload


def load_user(user_id, token_version=None):
    row = db.one("accounts.get_auth_user", id=int(user_id))
    if not row or not row["is_active"]:
        raise exceptions.AuthenticationFailed("User inactive or not found.")
    if token_version is not None and row["token_version"] != token_version:
        raise exceptions.AuthenticationFailed("Session has been revoked. Please log in again.")
    return AuthUser(id=row["id"], username=row["username"], full_name=row["full_name"],
                    role_code=row["role_code"], role_name=row["role_name"],
                    permissions=set(row["permissions"]), area_ids=list(row["area_ids"]))


class JWTAuthentication(BaseAuthentication):
    def authenticate(self, request):
        header = get_authorization_header(request).split()
        if not header or header[0].lower() != b"bearer":
            return None
        if len(header) != 2:
            raise exceptions.AuthenticationFailed("Invalid Authorization header.")
        payload = decode(header[1].decode(), "access")
        return load_user(payload["sub"], payload.get("tv")), payload

    def authenticate_header(self, request):
        return 'Bearer realm="api"'


class IsAuthenticated(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and getattr(request.user, "is_authenticated", False))


# ---------- helpers used by every view ----------

def require(request, module, *actions):
    """Raise 403 unless the user's role has module.<one of actions>."""
    if not request.user.can(module, *actions):
        raise exceptions.PermissionDenied(f"Your role ({request.user.role_name}) is not allowed to do this.")


def check_area(request, area_id):
    """Never trust an area id from the client."""
    if area_id is None or int(area_id) not in request.user.area_ids:
        raise exceptions.PermissionDenied("You do not have access to this area.")
    return int(area_id)


def scoped_area_ids(request):
    """Area ids for list/report queries: all of the user's areas, or one via ?area=<id> (validated)."""
    area = request.query_params.get("area")
    if area in (None, "", "all"):
        return request.user.area_ids
    if not str(area).isdigit():
        raise exceptions.ValidationError({"area": "Invalid area."})
    return [check_area(request, area)]


def client_ip(request):
    fwd = request.META.get("HTTP_X_FORWARDED_FOR")
    return (fwd.split(",")[0].strip() if fwd else request.META.get("REMOTE_ADDR")) or None
