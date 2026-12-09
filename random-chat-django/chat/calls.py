"""Tokens and removals with the purpleUMe Python SDK."""

import logging

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from purpleume import AccessToken, Client, Grants, NotFoundError

from . import matchmaker

log = logging.getLogger(__name__)

# Seconds a token can be used to join. People already in the call stay
# connected after that; the page's getToken asks for a new one when it reconnects.
TOKEN_TTL = 600

# Written out: anything left out of grants is allowed.
GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=True)


def _secret() -> str:
    if not settings.PURPLEUME_API_SECRET:
        raise ImproperlyConfigured("Set PURPLEUME_API_SECRET in .env (see .env.example).")
    return settings.PURPLEUME_API_SECRET


def mint(room: str, identity: str) -> str:
    """A token for one match, signed locally: the room and the identity come from the server."""
    return AccessToken(_secret()).mint(
        room=room,
        identity=identity,
        ttl=TOKEN_TTL,
        grants=GRANTS,
        # Moderate this participant's video, whatever the project's default is.
        moderation=True,
    )


def client() -> Client:
    return Client(_secret())


def remove_and_ban(room: str, identity: str, ip: str, reason: str) -> None:
    """Out of the call and out of matching: after a report, or when moderation flags them."""
    # Out of matching for a day, with their IP address when it is known. This
    # comes first, so that they stay out even if the request below fails.
    matchmaker.ban(identity, ip, reason)
    try:
        # Out of the room now, and kept out of it until their token expires.
        client().participants.remove(room, identity, ban=True)
    except NotFoundError:
        pass  # they had already left
