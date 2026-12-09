"""Tokens, signed locally, and closing the rooms of consultations that have
ended. Server-side only."""

import logging

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from purpleume import AccessToken, Client, Grants, NotFoundError

from .models import Booking, due_to_close
from .web import ConfigError

log = logging.getLogger(__name__)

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
    """The REST API: closing a booking's room when its time is over."""
    global _client
    if _client is None:
        _client = Client(_secret())
    return _client


def reset() -> None:
    """For the tests, which change the secret or replace the client."""
    global _tokens, _client
    _tokens = _client = None


# Written out: a token without grants allows everything.
GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"])


# purpleume:excerpt start
def mint(booking: Booking, role: str, ttl: int) -> str:
    """A connection token for one booking. The room and the identity come
    from the booking and the role, never from the browser."""
    return access_token().mint(
        room=booking.room,
        identity=role,  # two people per room: "consultant" and "client"
        name=booking.client_name if role == "client" else "Consultant",
        # Seconds to join. Never past the end of the slot (see rules.py).
        ttl=ttl,
        grants=GRANTS,
        # Moderate this participant's video, whatever the project's default is.
        moderation=True,
    )
# purpleume:excerpt end


def close_ended_rooms(now=None) -> int:
    """Closes the room of every paid booking whose time is over: purpleUMe
    disconnects whoever is still in it. Their tokens have expired by then
    (rules.py), and the token view refuses new ones, so nobody can join
    again. Safe to run often and from several places at once."""
    now = now or timezone.now()
    closed = 0
    for booking in due_to_close(now):
        try:
            rest().rooms.close(booking.room)
        except NotFoundError:
            pass  # nobody is in the room, so there is nothing to close
        except Exception:
            # A network error, for example: tried again on the next run.
            log.exception("closing room %s", booking.room)
            continue
        Booking.objects.filter(id=booking.id).update(closed=True)
        log.info("room closed: booking %s, room %s", booking.id, booking.room)
        closed += 1
    return closed


def close_ended_rooms_now_and_then() -> None:
    """The lazy check: close the rooms of consultations that have ended, at
    most once every 30 seconds whoever asks. The pages of a consultation ask
    for its status every 20 seconds, so a room is closed soon after its end
    while anyone is still on the page. The scheduled job (/api/cron/close-rooms
    or `manage.py close_rooms`) covers the time when nobody is."""
    if not cache.add("close-rooms", 1, 30):
        return
    try:
        close_ended_rooms()
    except ConfigError:
        raise
    except Exception:
        log.exception("closing ended rooms")
