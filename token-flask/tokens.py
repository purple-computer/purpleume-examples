"""Who gets which grants, and the one function that signs a token.

The view in app.py only does sign-in and JSON. This module takes a user and a
room and returns a token, so a CLI command or a background job can mint one
the same way without going through HTTP.
"""

from __future__ import annotations

from dataclasses import dataclass

from purpleume import AccessToken, Grants

# purpleume:excerpt start
# Seconds a token can be used to join. People already in the call stay
# connected after that; the page's getToken asks again when it reconnects.
TOKEN_TTL = 600

# What each role may do. Written out in full: anything left out of grants is
# allowed. The page has no chat, so nobody gets the message grant.
GRANTS = {
    "host": Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=False),
    "viewer": Grants(publish=False, subscribe=True, sources=[], message=False),
}


@dataclass(frozen=True)
class User:
    """The signed-in user, as the session keeps it."""

    id: str
    name: str
    role: str


class NotAllowed(Exception):
    """The user may not enter the room."""


def may_enter(user: User, room: str, rooms: list[str]) -> bool:
    """Which room: only the rooms of this app. Look up membership in your database here."""
    return user.role in GRANTS and room in rooms


def mint_for(signer: AccessToken, user: User, room: str, rooms: list[str]) -> str:
    """A token for this user in this room. Raises NotAllowed, or purpleume.ValidationError for a bad room name."""
    if not may_enter(user, room, rooms):
        raise NotAllowed(room)
    # The identity and the grants come from the session, never from the request.
    return signer.mint(room=room, identity=user.id, name=user.name, ttl=TOKEN_TTL, grants=GRANTS[user.role])
# purpleume:excerpt end
