"""Tokens and the REST client, with the purpleUMe Python SDK."""

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from purpleume import AccessToken, Client, Grants

# Seconds a token can be used to join. People already in the call stay
# connected after that; getToken asks for a new one when the SDK reconnects.
TOKEN_TTL = 600

# Written out: a token without grants allows everything. Only the agent may
# share a screen. Neither side needs messages here.
AGENT_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=False)
VISITOR_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False)


def _secret() -> str:
    if not settings.PURPLEUME_API_SECRET:
        raise ImproperlyConfigured("Set PURPLEUME_API_SECRET in .env (see .env.example).")
    return settings.PURPLEUME_API_SECRET


def mint(*, room: str, identity: str, name: str, agent: bool) -> str:
    """The token of one side of a call, signed locally. The room and the
    identity come from the server, never from the browser."""
    return AccessToken(_secret()).mint(
        room=room,
        identity=identity,
        name=name,
        ttl=TOKEN_TTL,
        grants=AGENT_GRANTS if agent else VISITOR_GRANTS,
    )


def client() -> Client:
    """The REST API: closing a call's room when one side hangs up."""
    return Client(_secret())
