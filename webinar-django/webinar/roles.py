"""Who is who. Presenters are Django users (staff, or in the Presenters
group) who signed in; attendees type a name, kept in their session with a
random id. The role is part of the identity in the room, so every page can
tell who presents."""

import re
import secrets
from dataclasses import dataclass

PRESENTERS_GROUP = "Presenters"
SESSION_KEY = "attendee"
MAX_NAME = 40


@dataclass(frozen=True)
class Person:
    role: str  # "presenter" or "attendee"
    identity: str
    name: str

    @property
    def presenter(self) -> bool:
        return self.role == "presenter"


def is_presenter_user(user) -> bool:
    return user.is_authenticated and (user.is_staff or user.groups.filter(name=PRESENTERS_GROUP).exists())


def person_of(request) -> Person | None:
    """The person behind a request, or None before they joined. Never read
    from the request body: the session and the sign-in decide."""
    user = request.user
    if is_presenter_user(user):
        return Person("presenter", f"presenter-{user.pk}", (user.get_full_name() or user.get_username())[:MAX_NAME])
    attendee = request.session.get(SESSION_KEY)
    if isinstance(attendee, dict) and re.fullmatch(r"[0-9a-f]{12}", str(attendee.get("id", ""))):
        return Person("attendee", f"attendee-{attendee['id']}", str(attendee.get("name", ""))[:MAX_NAME])
    return None


def join_as_attendee(request, name: str) -> Person:
    request.session[SESSION_KEY] = {"id": secrets.token_hex(6), "name": name[:MAX_NAME]}
    return person_of(request)


def is_presenter_identity(identity: str) -> bool:
    return identity.startswith("presenter-")
