"""Fixed-window request counters in Django's cache."""

import time

from django.core.cache import cache


def over_limit(key: str, limit: int, window: int) -> bool:
    """Counts one request for `key`. True when it is over `limit` in `window` seconds."""
    bucket = f"rl:{key}:{int(time.time()) // window}"
    cache.add(bucket, 0, window)
    try:
        return cache.incr(bucket) > limit
    except ValueError:  # the bucket expired between add and incr
        return False
