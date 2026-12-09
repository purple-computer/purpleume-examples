"""The queue of visitors, with the Django ORM."""

import hashlib
import hmac
import logging
import secrets
import uuid
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from purpleume import NotFoundError, PurpleumeError

from . import calls
from .models import SupportCall

log = logging.getLogger(__name__)

# A waiting visitor whose widget has not asked for this long has left.
WAIT_TTL = timedelta(seconds=30)
# How long an answered call can still get tokens, so that both sides can reconnect.
CALL_TTL = timedelta(hours=2)
# At most this many people wait at once; the next ones are told to try later.
MAX_WAITING = 50


def new_key() -> str:
    return secrets.token_urlsafe(24)


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def _fresh_waiting():
    return SupportCall.objects.filter(state=SupportCall.State.WAITING, seen_at__gte=timezone.now() - WAIT_TTL)


def waiting() -> list[SupportCall]:
    """Waiting visitors, oldest first."""
    return list(_fresh_waiting().order_by("created_at")[:MAX_WAITING])


def create(name: str, page: str, origin: str) -> tuple[SupportCall, str] | None:
    """A new ticket and the key for it, or None when the queue is full."""
    if _fresh_waiting().count() >= MAX_WAITING:
        return None
    key = new_key()
    call = SupportCall.objects.create(key_hash=hash_key(key), name=name, page=page, origin=origin, seen_at=timezone.now())
    return call, key


def visitor_call(ticket, key) -> SupportCall | None:
    """The call, when the key is the one the widget got for it. A waiting
    ticket lives on with each request; a stale one has ended."""
    if not isinstance(ticket, str) or not isinstance(key, str):
        return None
    try:
        ticket = uuid.UUID(ticket)
    except ValueError:
        return None
    call = SupportCall.objects.filter(pk=ticket).first()
    # Compares digests, so that the time taken says nothing about the value.
    if call is None or not hmac.compare_digest(hash_key(key), call.key_hash):
        return None
    now = timezone.now()
    if call.state == SupportCall.State.WAITING:
        if call.seen_at < now - WAIT_TTL:
            SupportCall.objects.filter(pk=call.pk, state=SupportCall.State.WAITING).update(state=SupportCall.State.ENDED, ended_at=now)
            call.state = SupportCall.State.ENDED
        else:
            call.seen_at = now
            call.save(update_fields=["seen_at"])
    elif call.state == SupportCall.State.ACCEPTED and call.accepted_at < now - CALL_TTL:
        return None
    return call


def position(call: SupportCall) -> int:
    return _fresh_waiting().filter(created_at__lte=call.created_at).count()


def accept(ticket, agent) -> SupportCall | None:
    """Gives a waiting visitor to one agent. None when it was not waiting
    (someone else answered, or the visitor left)."""
    with transaction.atomic():
        # The row stays locked until the transaction ends, so a second agent
        # answering at the same moment finds it accepted already.
        call = _fresh_waiting().select_for_update().filter(pk=ticket).first()
        if call is None:
            return None
        call.state, call.agent, call.accepted_at = SupportCall.State.ACCEPTED, agent, timezone.now()
        call.save(update_fields=["state", "agent", "accepted_at"])
        return call


def agent_call(ticket, agent) -> SupportCall | None:
    """An answered call of this agent, still able to get tokens."""
    return SupportCall.objects.filter(
        pk=ticket, agent=agent, state=SupportCall.State.ACCEPTED, accepted_at__gte=timezone.now() - CALL_TTL
    ).first()


def end(call: SupportCall) -> None:
    """Ends a call: when it had been answered, the room is closed, which
    disconnects whoever is still in it."""
    with transaction.atomic():
        before = SupportCall.objects.select_for_update().get(pk=call.pk).state
        SupportCall.objects.filter(pk=call.pk).update(state=SupportCall.State.ENDED, ended_at=timezone.now())
    if before != SupportCall.State.ACCEPTED:
        return
    try:
        calls.client().rooms.close(call.room)
    except NotFoundError:
        pass  # everyone had already left, and the room ended by itself
    except PurpleumeError as err:
        log.error("closing %s failed: %s", call.room, err)
