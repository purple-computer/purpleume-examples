"""Request limits per visitor and per IP address, counted in Django's cache,
so one client cannot drain the queue or your allowance."""

import functools
import time

from django.core.cache import cache
from django.http import JsonResponse

from . import visitors


def _over(key: str, limit: int, window: int) -> bool:
    bucket = f"rl:{key}:{int(time.time()) // window}"
    cache.add(bucket, 0, window)
    try:
        return cache.incr(bucket) > limit
    except ValueError:  # the bucket expired between add and incr
        return False


def rate_limit(kind: str, limit: int, window: int):
    """At most `limit` requests of this kind per visitor in `window` seconds,
    and four times that per IP address."""

    def decorator(view):
        @functools.wraps(view)
        def wrapped(request, *args, **kwargs):
            checks = []
            if visitor := visitors.of(request):
                checks.append((f"{kind}:id:{visitor}", limit))
            if address := visitors.ip(request):
                checks.append((f"{kind}:ip:{address}", limit * 4))
            if any(_over(key, n, window) for key, n in checks):
                return JsonResponse({"error": "too many requests, slow down"}, status=429)
            return view(request, *args, **kwargs)

        return wrapped

    return decorator
