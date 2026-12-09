"""The student's link: the room, signed by this server with Django's signing
(a key derived from SECRET_KEY) and valid for the length of a lesson. The
link is not a connection token: the page posts it to the token view, which
mints one."""

from django.core import signing

from .models import LESSON_TTL

SALT = "tutoring-whiteboard-django.student-link"


def student_link(room: str) -> str:
    return signing.dumps({"room": room}, salt=SALT, compress=False)


def room_of(link) -> str | None:
    """The room of a student link made by this server and not expired, or None."""
    if not isinstance(link, str) or len(link) > 200:
        return None
    try:
        data = signing.loads(link, salt=SALT, max_age=LESSON_TTL)
    except signing.BadSignature:  # also SignatureExpired
        return None
    room = data.get("room") if isinstance(data, dict) else None
    return room if isinstance(room, str) else None
