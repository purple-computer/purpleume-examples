"""Tokens and closing rooms with the purpleUMe Python SDK."""

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from purpleume import AccessToken, Client, Grants, NotFoundError

# Seconds a token can be used to join. People already in the visit stay
# connected after that; the page's getToken asks for a new one when it
# reconnects, and gets it only while the visit is admitted.
TOKEN_TTL = 600

# Written out: anything left out of grants is allowed. Both sides send camera
# and microphone, and may send chat messages.
GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=True)


def _secret() -> str:
    if not settings.PURPLEUME_API_SECRET:
        raise ImproperlyConfigured("Set PURPLEUME_API_SECRET in .env (see .env.example).")
    return settings.PURPLEUME_API_SECRET


def mint(room: str, identity: str, name: str) -> str:
    """A token for one visit, signed locally without a request to purpleUMe."""
    return AccessToken(_secret()).mint(room=room, identity=identity, name=name, ttl=TOKEN_TTL, grants=GRANTS)


def client() -> Client:
    return Client(_secret())


def close_room(room: str) -> None:
    """Disconnects whoever is still in the visit."""
    try:
        client().rooms.close(room)
    except NotFoundError:
        pass  # nobody was in it
