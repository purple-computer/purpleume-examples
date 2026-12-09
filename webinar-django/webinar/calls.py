"""Tokens and server messages with the purpleUMe Python SDK."""

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from purpleume import AccessToken, Client, Grants

from .roles import Person

# Seconds a token is valid for joining. The SDK asks again through getToken
# when it reconnects later.
TOKEN_TTL = 600

# Written out: a token without grants allows everything.
PRESENTER_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=True)
# Attendees watch and listen. The message grant lets them send questions;
# they receive messages without it.
ATTENDEE_GRANTS = Grants(publish=False, subscribe=True, sources=[], message=True)


def _secret() -> str:
    if not settings.PURPLEUME_API_SECRET:
        raise ImproperlyConfigured("Set PURPLEUME_API_SECRET (see .env.example).")
    return settings.PURPLEUME_API_SECRET


def mint(person: Person) -> str:
    """A token for the webinar room, by role, signed locally."""
    return AccessToken(_secret()).mint(
        room=settings.WEBINAR_ROOM,
        identity=person.identity,
        name=person.name,
        ttl=TOKEN_TTL,
        grants=PRESENTER_GRANTS if person.presenter else ATTENDEE_GRANTS,
    )


def client() -> Client:
    return Client(_secret())
