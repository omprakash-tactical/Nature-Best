"""Turns database errors into clean HTTP 400 responses (the request's transaction is rolled back)."""
import logging

from psycopg import errors as pg
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_handler

log = logging.getLogger(__name__)

FRIENDLY = {
    "stock_quantity_check": "Stock cannot go below zero.",
    "walkin_no_udhar": "Walk-in sales must be fully paid. Select a customer to give udhar.",
    "users_username_key": "This username is already taken.",
    "areas_name_key": "An area with this name already exists.",
    "areas_code_key": "An area with this code already exists.",
    "products_sku_key": "A product with this SKU already exists.",
    "assets_asset_code_key": "An asset with this code already exists.",
    "ux_settlement_area_period_user": "A settlement for this area and month already exists.",
}


def exception_handler(exc, context):
    if isinstance(exc, pg.RaiseException):  # business rule from a SQL function
        return Response({"detail": exc.diag.message_primary}, status=400)
    if isinstance(exc, (pg.UniqueViolation, pg.CheckViolation, pg.ForeignKeyViolation, pg.NotNullViolation)):
        name = exc.diag.constraint_name or ""
        msg = FRIENDLY.get(name)
        if not msg:
            if isinstance(exc, pg.UniqueViolation):
                msg = "This record already exists."
            elif isinstance(exc, pg.ForeignKeyViolation):
                msg = "A linked record does not exist, or this record is still in use."
            else:
                msg = f"Invalid value ({name or exc.diag.column_name})."
        return Response({"detail": msg, "constraint": name}, status=400)
    if isinstance(exc, pg.Error):
        log.exception("Database error")
        return Response({"detail": "Database error. Please try again."}, status=500)
    return drf_handler(exc, context)
