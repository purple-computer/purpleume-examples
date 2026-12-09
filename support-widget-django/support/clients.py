"""Where a request comes from: the client's IP address, and the origin of
the page that sent it."""

from urllib.parse import urlsplit

from django.conf import settings


def ip(request) -> str:
    """The socket's address, or with TRUST_PROXY=1 the first entry of
    X-Forwarded-For, which Render's and Railway's proxies write."""
    address = request.META.get("REMOTE_ADDR", "")
    if settings.TRUST_PROXY:
        address = request.META.get("HTTP_X_FORWARDED_FOR", "").split(",")[0].strip() or address
    return address


def same_host(request, origin: str) -> bool:
    """True when the request comes from a page of this server itself."""
    try:
        return urlsplit(origin).netloc == request.get_host()
    except Exception:  # get_host raises for a host that is not allowed
        return False


def origin_allowed(request, origin: str | None) -> bool:
    return bool(origin) and (origin in settings.ALLOWED_ORIGINS or same_host(request, origin))
