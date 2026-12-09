"""Pairing, Next, leaving and bans, with the Django ORM.

Every change to the queue happens inside one transaction that first locks
the QueueLock row, so two people who ask at the same moment can never both
take the same waiting person.
"""

import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from .models import Ban, Call, QueueLock, RecentPair, Ticket

# A waiting visitor who has not asked for this long has left.
WAITING_TTL = timedelta(seconds=15)
# Two people who were paired are not paired again for this long.
RECENT = timedelta(minutes=5)
# How long a call is remembered, so that it can still be reported.
CALL_TTL = timedelta(hours=2)
# How many people in the queue are looked at for one match.
SCAN = 50
# How long someone who was reported or flagged stays out of matching.
BAN_TTL = timedelta(days=1)


@dataclass(frozen=True)
class MatchResult:
    status: str  # "waiting", "matched" or "banned"
    room: str = ""
    peer: str = ""


@contextmanager
def _locked():
    """One transaction holding the queue's lock (the row made by migration 0002)."""
    with transaction.atomic():
        QueueLock.objects.select_for_update().get(pk=1)
        yield


def is_banned(visitor: str, ip: str) -> bool:
    keys = [f"id:{visitor}"] + ([f"ip:{ip}"] if ip else [])
    return Ban.objects.filter(key__in=keys, until__gt=timezone.now()).exists()


def match(visitor: str, ip: str) -> MatchResult:
    """Pairs the visitor with someone waiting, or puts them in the queue. The
    page calls it again and again while it waits, and each call also says
    the visitor is still there."""
    if is_banned(visitor, ip):
        return MatchResult("banned")
    now = timezone.now()
    with _locked():
        Ticket.objects.filter(seen_at__lt=now - WAITING_TTL).delete()
        mine = Ticket.objects.filter(pk=visitor).first()
        if mine and mine.state == Ticket.State.MATCHED:
            mine.seen_at = now
            mine.save(update_fields=["seen_at"])
            return MatchResult("matched", mine.room, mine.peer)

        recent = set(
            RecentPair.objects.filter(visitor=visitor, until__gt=now).values_list("other", flat=True)
        ) | set(RecentPair.objects.filter(other=visitor, until__gt=now).values_list("visitor", flat=True))
        waiting = Ticket.objects.filter(state=Ticket.State.WAITING).exclude(pk=visitor).order_by("queued_at")[:SCAN]
        for other in waiting:
            if other.visitor in recent:
                continue
            room = f"random-{uuid.uuid4()}"
            Ticket.objects.filter(pk=other.visitor).update(state=Ticket.State.MATCHED, room=room, peer=visitor, seen_at=now)
            Ticket.objects.update_or_create(
                pk=visitor,
                defaults={"state": Ticket.State.MATCHED, "room": room, "peer": other.visitor, "ip": ip, "queued_at": now, "seen_at": now},
            )
            for me, peer, my_ip, peer_ip in ((visitor, other.visitor, ip, other.ip), (other.visitor, visitor, other.ip, ip)):
                Call.objects.update_or_create(pk=me, defaults={"room": room, "peer": peer, "ip": my_ip, "peer_ip": peer_ip, "started_at": now})
                RecentPair.objects.update_or_create(visitor=me, other=peer, defaults={"until": now + RECENT})
            return MatchResult("matched", room, other.visitor)

        if mine:
            mine.seen_at, mine.ip = now, ip
            mine.save(update_fields=["seen_at", "ip"])
        else:
            Ticket.objects.create(visitor=visitor, state=Ticket.State.WAITING, ip=ip, queued_at=now, seen_at=now)
        return MatchResult("waiting")


def leave(visitor: str) -> None:
    """Takes the visitor out of the queue and out of their match."""
    with _locked():
        Ticket.objects.filter(pk=visitor).delete()


def current_call(visitor: str) -> Call | None:
    """The call the visitor was last matched into, for a while after it ends."""
    return Call.objects.filter(pk=visitor, started_at__gt=timezone.now() - CALL_TTL).first()


def ban(visitor: str, ip: str, reason: str, ttl: timedelta = BAN_TTL) -> None:
    """Keeps an identity, and an IP address when known, out of matching."""
    until = timezone.now() + ttl
    for key in [f"id:{visitor}"] + ([f"ip:{ip}"] if ip else []):
        Ban.objects.update_or_create(key=key, defaults={"until": until, "reason": reason})
