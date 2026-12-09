"""What this app asks of purpleUMe: tokens, signed locally, and the REST API
to remove a participant. Server-side only."""

import json

from django.conf import settings
from purpleume import AccessToken, Client, Grants

from .web import ConfigError

# Written out: a token without grants allows everything. The candidate talks
# and is seen but sends no messages; panel chat is for interviewers.
CANDIDATE_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False)
INTERVIEWER_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=True)
# Seconds to join; the SDK asks for a new one when it reconnects.
TOKEN_TTL = 600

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
def token_for(interview, *, interviewer: dict | None = None) -> str:
    """A token for the interview's room: for a signed-in interviewer (from the
    session), or for the candidate when interviewer is None."""
    if interviewer:
        identity, name, role, grants = interviewer["id"], interviewer["name"], "interviewer", INTERVIEWER_GRANTS
    else:
        identity, name, role, grants = interview.candidate_identity, interview.candidate_name, "candidate", CANDIDATE_GRANTS
    return access_token().mint(
        room=interview.room,  # interview-<id>, from the database row
        identity=identity,
        name=name,
        metadata=json.dumps({"role": role}),
        ttl=TOKEN_TTL,
        grants=grants,
    )
# purpleume:excerpt end
