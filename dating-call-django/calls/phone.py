"""The life of a call: ringing, answered, ended. The views call these.

Each function runs in one transaction. settings.py makes SQLite take the write
lock when a transaction starts, so two requests never change calls at once;
on PostgreSQL, add select_for_update() to the queries that read a call.

In your application this is the part that rings the other person. Most apps
already reach a user's phone or browser (push notifications, a WebSocket);
the page here asks once a second, which also tells the server who is still
there.
"""

from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .models import Block, Call

#: How long an ended call is still shown, so that the page can say why it ended.
KEEP_ENDED = timedelta(hours=2)


def _end(call: Call, reason: str, by=None, now=None) -> Call:
    if call.state != Call.State.ENDED:
        call.state = Call.State.ENDED
        call.reason = reason
        call.ended_by = by
        call.ended_at = now or timezone.now()
        call.save(update_fields=["state", "reason", "ended_by", "ended_at"])
    return call


def _expire(call: Call, now) -> Call:
    reason = call.expiry(now)
    return _end(call, reason, None, now) if reason else call


def _open_calls(user, now):
    calls = Call.objects.filter(Q(caller=user) | Q(callee=user)).exclude(state=Call.State.ENDED)
    return [c for c in calls if _expire(c, now).state != Call.State.ENDED]


@transaction.atomic
def start(caller, callee) -> tuple[Call | None, str | None]:
    """Rings `callee`, unless one of the two is in a call that is not over, or one blocked the other."""
    now = timezone.now()
    if Block.between(caller, callee, now):
        return None, "blocked"
    if _open_calls(caller, now) or _open_calls(callee, now):
        return None, "busy"
    return Call.objects.create(caller=caller, callee=callee, created=now, caller_seen=now, callee_seen=now), None


@transaction.atomic
def poll(user) -> Call | None:
    """The user's latest call (also for a while after it ended), and a note that the user is still there."""
    now = timezone.now()
    call = Call.objects.filter(Q(caller=user) | Q(callee=user)).first()
    if call is None:
        return None
    if call.state != Call.State.ENDED:
        field = "caller_seen" if call.caller_id == user.pk else "callee_seen"
        call = _expire(call, now)
        if call.state != Call.State.ENDED:
            setattr(call, field, now)
            call.save(update_fields=[field])
    elif call.ended_at and now - call.ended_at > KEEP_ENDED:
        return None
    return call


@transaction.atomic
def accept(call_id: str, user) -> Call | None:
    """The person called answers. None unless the call rings for them."""
    now = timezone.now()
    call = Call.objects.filter(pk=call_id, callee=user).first()
    if call is None or _expire(call, now).state != Call.State.RINGING:
        return None
    call.state = Call.State.ACTIVE
    call.answered_at = now
    call.callee_seen = now
    call.save(update_fields=["state", "answered_at", "callee_seen"])
    return call


@transaction.atomic
def hang_up(call: Call, user) -> Call:
    """Cancel (the caller, while it rings), decline (the person called, while it rings) or hang up."""
    call.refresh_from_db()
    if call.state == Call.State.ACTIVE:
        reason = Call.Reason.HUNG_UP
    elif call.caller_id == user.pk:
        reason = Call.Reason.CANCELED
    else:
        reason = Call.Reason.DECLINED
    return _end(call, reason, user)


@transaction.atomic
def end(call: Call, reason: str, by=None) -> Call:
    call.refresh_from_db()
    return _end(call, reason, by)


def get_open(call_id: str) -> Call | None:
    """A call, with an expired one ended first."""
    call = Call.objects.select_related("caller", "callee").filter(pk=call_id).first()
    if call is not None and call.state != Call.State.ENDED:
        with transaction.atomic():
            call = _expire(call, timezone.now())
    return call


def block(blocker, blocked, days: int) -> None:
    Block.objects.create(blocker=blocker, blocked=blocked, until=timezone.now() + timedelta(days=days))
