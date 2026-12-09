"""Small helpers of the JSON views: settings that are missing, request
bodies, passcodes and rate limits."""

import functools
import hashlib
import hmac
import json
import logging
import unicodedata

from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse
from django.views.decorators.cache import never_cache

log = logging.getLogger(__name__)


class ConfigError(Exception):
    """A missing or wrong setting: answered as a 500 that says what to set."""


def api(view):
    """JSON views: never cached, and a ConfigError becomes a 500 with its message."""

    @never_cache
    @functools.wraps(view)
    def wrapper(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except ConfigError as err:
            log.error("%s", err)
            return JsonResponse({"error": str(err)}, status=500)

    return wrapper


def error(message: str, status: int) -> JsonResponse:
    return JsonResponse({"error": message}, status=status)


def body(request) -> dict:
    """The JSON object of the request, or {} when there is none."""
    try:
        value = json.loads(request.body or b"{}")
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def passcode_matches(given, expected: str, name: str, min_length: int) -> bool:
    if len(expected) < min_length:
        raise ConfigError(f"Set {name} to at least {min_length} characters (see .env.example).")
    if not isinstance(given, str):
        return False
    # Digests of the same length, compared in constant time: the answer time
    # says nothing about how much of the passcode was right.
    return hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest())


def clean_name(value, max_length: int = 40) -> str:
    """A display name as typed: one line, no control characters, at most max_length characters."""
    if not isinstance(value, str):
        return ""
    text = "".join(c for c in unicodedata.normalize("NFC", value) if unicodedata.category(c)[0] != "C")
    return " ".join(text.split())[:max_length].strip()


def client_ip(request) -> str:
    """The visitor's address. Behind Render's or Railway's proxy, from X-Forwarded-For."""
    if settings.TRUST_X_FORWARDED_FOR:
        forwarded = request.headers.get("X-Forwarded-For", "")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "")


def hit(key: str, limit: int, window: int) -> bool:
    """Counts one request for key in a fixed window. False when over the limit."""
    key = f"rl:{key}"
    if cache.add(key, 1, window):
        return True
    try:
        return cache.incr(key) <= limit
    except ValueError:  # expired between add and incr
        cache.add(key, 1, window)
        return True


def limited(request, kind: str, limit: int, window: int):
    """A 429 when this address made too many requests of this kind, else None."""
    if hit(f"{kind}:{client_ip(request)}", limit, window):
        return None
    return error("too many requests, slow down", 429)
