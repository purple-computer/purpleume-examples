"""Tokens, signed locally, and the REST client that mutes students, sends
messages from the server and closes rooms. Server-side only."""

import json

from django.conf import settings
from purpleume import AccessToken, Client, Grants

from .models import Student
from .web import ConfigError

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


# Written out: a token without grants allows everything.
TEACHER_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=True)
SPEAKER_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=True)
# Watches, listens and chats. Publishing anything is refused.
LISTENER_GRANTS = Grants(publish=False, subscribe=True, sources=[], message=True)


# purpleume:excerpt start
def mint_for(session: dict, room: str) -> str:
    """A connection token for the session's class. The room and the identity
    come from the server; whether a student may publish comes from the
    database, where only the teacher can change it."""
    base = {
        "room": room,
        "identity": session["identity"],
        "ttl": 600,  # seconds to join; people already in the class stay connected
        # Moderate this participant's video, whatever the project's default is.
        "moderation": True,
    }
    if session["role"] == "teacher":
        return access_token().mint(**base, name="Teacher", metadata=json.dumps({"role": "teacher"}), grants=TEACHER_GRANTS)
    allowed = Student.objects.filter(identity=session["identity"], classroom_id=session["code"], allowed=True).exists()
    return access_token().mint(
        **base,
        name=session["name"],
        metadata=json.dumps({"role": "student"}),
        grants=SPEAKER_GRANTS if allowed else LISTENER_GRANTS,
    )
# purpleume:excerpt end
