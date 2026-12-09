"""Request limits per user and per IP address, counted in Django's cache."""

import ipaddress
import os

from django.core.cache import cache
from django.http import JsonResponse

# Render and Railway put the client's address first in X-Forwarded-For. Without
# such a proxy in front, a client could write that header itself.
BEHIND_PROXY = bool(os.environ.get("RENDER") or os.environ.get("RAILWAY_PUBLIC_DOMAIN"))


def client_ip(request) -> str:
    forwarded = request.headers.get("X-Forwarded-For", "") if BEHIND_PROXY else ""
    ip = forwarded.split(",")[0].strip() if forwarded else request.META.get("REMOTE_ADDR", "")
    try:
        # On your computer everyone shares the loopback address: it says nothing about who they are.
        return "" if ipaddress.ip_address(ip).is_loopback else ip
    except ValueError:
        return ""


def _hit(key: str, limit: int, window: int) -> bool:
    cache.add(key, 0, window)
    try:
        return cache.incr(key) <= limit
    except ValueError:  # expired between add and incr
        cache.set(key, 1, window)
        return True


def limited(request, kind: str, limit: int, window: int) -> JsonResponse | None:
    """A 429 answer when the user or their IP address is over the limit, else None."""
    ip = client_ip(request)
    ok = _hit(f"limit:{kind}:user:{request.user.pk}", limit, window) and (not ip or _hit(f"limit:{kind}:ip:{ip}", limit * 4, window))
    return None if ok else JsonResponse({"error": "too many requests, slow down"}, status=429)
