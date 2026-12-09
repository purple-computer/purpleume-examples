"""Who a visitor is. People are anonymous here: the rules page gives each a
random id in their session, and that is all the server knows about them.

The id is also the participant identity that the other person sees. That is
safe: what proves who you are is the session cookie, which only your browser
holds, not the id.
"""

import secrets

from django.conf import settings

SESSION_KEY = "visitor"


def start(request) -> str:
    """Called when the visitor accepts the rules."""
    if not is_visitor_id(request.session.get(SESSION_KEY)):
        request.session[SESSION_KEY] = "v-" + secrets.token_hex(16)
    return request.session[SESSION_KEY]


def of(request) -> str | None:
    """The visitor's id, or None before they accepted the rules."""
    value = request.session.get(SESSION_KEY)
    return value if is_visitor_id(value) else None


def is_visitor_id(value) -> bool:
    return isinstance(value, str) and len(value) == 34 and value.startswith("v-") and all(c in "0123456789abcdef" for c in value[2:])


def ip(request) -> str:
    """The client's IP address, or "" on your computer, where everyone shares
    the loopback address. With TRUST_PROXY=1, the first entry of
    X-Forwarded-For, which Render's and Railway's proxies write."""
    address = request.META.get("REMOTE_ADDR", "")
    if settings.TRUST_PROXY:
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "").split(",")[0].strip()
        address = forwarded or address
    return "" if is_loopback(address) else address


def is_loopback(address: str) -> bool:
    return address == "::1" or address.lower().removeprefix("::ffff:").startswith("127.")
