"""The purpleUMe server SDK, set up once from settings."""

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from purpleume import AccessToken, Client, Grants, NotFoundError

from .models import identity_of

#: Seconds a token can be used to join. People in the reading stay connected
#: after that; the page's getToken asks again when the SDK reconnects, and an
#: ended reading gets no new token.
TOKEN_TTL = 600
# Written out: a token without grants allows everything.
READING_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False)

_signer: AccessToken | None = None
_client: Client | None = None


def _secret() -> str:
    if not settings.PURPLEUME_API_SECRET:
        raise ImproperlyConfigured("Set PURPLEUME_API_SECRET (see .env.example).")
    return settings.PURPLEUME_API_SECRET


def signer() -> AccessToken:
    """Signs tokens locally, without a request to purpleUMe."""
    global _signer
    if _signer is None:
        _signer = AccessToken(_secret())
    return _signer


def client() -> Client:
    """The REST API: removing a participant, closing a room, listing events."""
    global _client
    if _client is None:
        _client = Client(_secret())
    return _client


def mint(room: str, user) -> str:
    """A connection token for one reading: the room and the identity come from the server."""
    return signer().mint(
        room=room,
        identity=identity_of(user),
        name=user.get_full_name() or user.get_username(),
        ttl=TOKEN_TTL,
        grants=READING_GRANTS,
        # Moderate this participant's video, whatever the project's default is.
        moderation=True,
    )


def remove(room: str, identity: str) -> None:
    try:
        client().participants.remove(room, identity)
    except NotFoundError:
        pass  # they had already left


def close_room(room: str) -> None:
    """Disconnects whoever is still in the room."""
    try:
        client().rooms.close(room)
    except NotFoundError:
        pass  # the room had already ended
