import ipaddress
from decimal import Decimal

from rest_framework.renderers import JSONRenderer
from rest_framework.utils.encoders import JSONEncoder


class _Encoder(JSONEncoder):
    def default(self, o):
        if isinstance(o, Decimal):
            return str(o)  # money stays exact: "1250.50", never a float
        if isinstance(o, (ipaddress.IPv4Address, ipaddress.IPv6Address)):
            return str(o)
        return super().default(o)


class DecimalSafeJSONRenderer(JSONRenderer):
    encoder_class = _Encoder
