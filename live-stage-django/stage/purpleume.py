"""Tokens, signed locally, and the REST client that removes a guest from the
stage. Server-side only."""

from django.conf import settings
from purpleume import AccessToken, Client, Grants, NotFoundError

from .models import Viewer, send_back
from .web import ConfigError

# The one room of this application.
ROOM = "live-stage"
# The host's identity when they go live from the browser.
HOST_IDENTITY = "host"
# The identity of a broadcast from OBS over WHIP.
STUDIO_IDENTITY = "studio"
# How long OBS can connect with a WHIP token.
WHIP_HOURS = 4
WHIP_URL = "https://global.rtc.purpleume.com/whip"

# Written out: a token without grants allows everything.
ON_STAGE = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False)
# Watch only: no track of any source can be published.
WATCH_ONLY = Grants(publish=False, subscribe=True, sources=[], message=False)

_tokens: AccessToken | None = None
_client: Client | None = None


def _secret() -> str:
    if not settings.PURPLEUME_API_SECRET:
        raise ConfigError("Set PURPLEUME_API_SECRET (see .env.example).")
    return settings.PURPLEUME_API_SECRET


def access_token() -> AccessToken:
    """Signs connection tokens locally, without a request to purpleUMe."""
    global _tokens
    if _tokens is None:
        _tokens = AccessToken(_secret())
    return _tokens


def rest() -> Client:
    global _client
    if _client is None:
        _client = Client(_secret())
    return _client


def reset() -> None:
    """For the tests, which change the secret or replace the client."""
    global _tokens, _client
    _tokens = _client = None


# purpleume:excerpt start
def viewer_token(viewer: Viewer) -> str:
    """A viewer's token, decided by the server from the database: view-only in
    the audience, a token that can publish on stage."""
    name = viewer.name or "Guest"
    if viewer.state == Viewer.State.STAGE:
        return access_token().mint(
            room=ROOM,
            identity=viewer.stage_identity,
            name=name,
            ttl=600,  # seconds to join; people already in the room stay connected
            grants=ON_STAGE,
            # Moderate this guest's video, whatever the project's default is.
            moderation=True,
        )
    return access_token().mint(room=ROOM, identity=viewer.id, name=name, ttl=600, grants=WATCH_ONLY)


def send_to_audience(viewer_id: str) -> bool:
    """The database first, so that the next token is view-only, then out of
    the room. With ban=True the stage identity cannot join again until its
    tokens expire, so a stage token the page still holds is of no use."""
    identity = send_back(viewer_id)
    if not identity:
        return False
    try:
        rest().participants.remove(ROOM, identity, ban=True)
    except NotFoundError:
        pass  # they had already left the room, or never joined it
    return True
# purpleume:excerpt end


def host_token() -> str:
    """The host's token for the browser: camera and microphone, moderated."""
    return access_token().mint(room=ROOM, identity=HOST_IDENTITY, name="Host", ttl=600, grants=ON_STAGE, moderation=True)


def whip_token() -> str:
    """The host's token for OBS over WHIP. It is the stream key: OBS uses the
    same token each time it connects, so it lasts the whole broadcast."""
    return access_token().mint(
        room=ROOM,
        identity=STUDIO_IDENTITY,  # one encoder at a time: a second one replaces the first
        name="Host",
        ttl=WHIP_HOURS * 3600,
        grants=Grants(publish=True, subscribe=False, sources=["camera", "microphone"], message=False),
        moderation=True,
    )
