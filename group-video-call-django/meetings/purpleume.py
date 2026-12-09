"""What this app asks of purpleUMe on the server: tokens, signed locally.
Server-side only."""

from django.conf import settings
from purpleume import AccessToken

from .web import ConfigError

_tokens: AccessToken | None = None


def access_token() -> AccessToken:
    """Signs connection tokens locally, without a request to purpleUMe."""
    global _tokens
    if not settings.PURPLEUME_API_SECRET:
        raise ConfigError("Set PURPLEUME_API_SECRET (see .env.example).")
    if _tokens is None:
        _tokens = AccessToken(settings.PURPLEUME_API_SECRET)
    return _tokens


def reset() -> None:
    """For the tests, which change the secret."""
    global _tokens
    _tokens = None
