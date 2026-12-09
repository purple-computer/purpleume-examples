"""Readings, balances and the minutes: everything that changes them."""

import datetime
import logging

from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from . import billing
from . import purpleume as pu
from .models import LedgerEntry, Presence, ProcessedEvent, Reader, Reading, Wallet, identity_of

log = logging.getLogger("readings")

#: The longest reading a client can start at once, whatever the balance.
MAX_MINUTES = 60
#: How long a reader counts as available after their page last said so.
AVAILABLE_SECONDS = 30


class Refused(Exception):
    """A reading that cannot start. `code` is for the page."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def credit(user, cents: int, note: str = "top-up") -> Wallet:
    """Adds to a client's balance. Call it from your payment provider's webhook."""
    with transaction.atomic():
        wallet, _ = Wallet.objects.get_or_create(user=user)
        Wallet.objects.filter(pk=wallet.pk).update(balance_cents=F("balance_cents") + cents)
        LedgerEntry.objects.create(wallet=wallet, amount_cents=cents, note=note)
    wallet.refresh_from_db()
    return wallet


def reader_heartbeat(reader: Reader, available: bool) -> None:
    until = timezone.now() + datetime.timedelta(seconds=AVAILABLE_SECONDS) if available else None
    Reader.objects.filter(pk=reader.pk).update(available_until=until)


def start(client_user, reader: Reader) -> Reading:
    """A new reading, for as many minutes as the client's balance covers at the reader's rate."""
    with transaction.atomic():
        if Reading.objects.filter(client=client_user, settled_at__isnull=True).exists():
            raise Refused("open_reading")
        reader.refresh_from_db()
        if reader.user_id == client_user.pk:
            raise Refused("own_reading")
        if not reader.is_available():
            raise Refused("unavailable")
        if reader.readings.filter(ended_at__isnull=True).exists():
            raise Refused("busy")
        wallet, _ = Wallet.objects.get_or_create(user=client_user)
        minutes = min(wallet.balance_cents // reader.rate_cents, MAX_MINUTES)
        if minutes < 1:
            raise Refused("balance")
        return Reading.objects.create(client=client_user, reader=reader, rate_cents=reader.rate_cents, max_minutes=minutes)


# --- participant events ------------------------------------------------------


def record(event) -> Reading | None:
    """Applies one participant event, once: the event id and the change are
    saved in one transaction. Returns the reading it changed, else None."""
    if event.type not in ("participant.joined", "participant.left"):
        return None
    reading_id = Reading.id_from_room(event.data.room.name)
    if reading_id is None:
        return None
    try:
        with transaction.atomic():
            ProcessedEvent.objects.create(id=event.id, type=event.type)
            reading = Reading.objects.filter(pk=reading_id).first()
            if reading is None:
                return None
            p = event.data.participant
            row, _ = Presence.objects.get_or_create(reading=reading, sid=p.sid, defaults={"identity": p.identity})
            for field, value in billing.presence_update(event.type, event.created, event.data.duration_seconds).items():
                setattr(row, field, value)
            row.save()
            return reading
    except IntegrityError:
        return None  # handled before


def catch_up(since: datetime.datetime) -> int:
    """Applies the participant events since `since` that did not arrive as
    webhooks (GET /v1/events keeps them for 30 days). Returns how many were new."""
    new = 0
    for event in pu.client().events.list_all(since=since):
        if record(event) is not None:
            new += 1
    return new


# --- ending and charging -----------------------------------------------------


def reader_identity(reading: Reading) -> str:
    return identity_of(reading.reader.user)


def presences_of(reading: Reading) -> list[billing.Presence]:
    return [
        billing.Presence(sid=p.sid, identity=p.identity, joined_at=p.joined_at, left_at=p.left_at, joined_hint=p.joined_hint)
        for p in reading.presences.all()
    ]


def seconds_together(reading: Reading, presences: list[billing.Presence], cut: float) -> int:
    return billing.together_seconds(presences, identity_of(reading.client), reader_identity(reading), cut)


def end(reading: Reading, reason: str, remove_client: bool = False) -> bool:
    """Ends a reading once and closes its room. False when it had ended already."""
    if not Reading.objects.filter(pk=reading.pk, ended_at__isnull=True).update(ended_at=timezone.now(), end_reason=reason):
        return False
    log.info("ended reading=%s reason=%s", reading.pk, reason)
    try:
        if remove_client:
            # The client's balance is used up: out of the room first, so their page says why.
            pu.remove(reading.room, identity_of(reading.client))
        pu.close_room(reading.room)
    except Exception:
        # The reading is over either way: an ended reading gets no new token.
        log.exception("could not close the room of reading=%s", reading.pk)
    return True


def settle(reading: Reading, minutes: int, seconds: int) -> bool:
    """Charges the minutes to the client's balance, once."""
    amount = minutes * reading.rate_cents
    with transaction.atomic():
        done = Reading.objects.filter(pk=reading.pk, ended_at__isnull=False, settled_at__isnull=True).update(
            settled_at=timezone.now(), seconds_together=seconds, charged_minutes=minutes, charged_cents=amount
        )
        if not done:
            return False
        if amount:
            wallet, _ = Wallet.objects.get_or_create(user=reading.client)
            Wallet.objects.filter(pk=wallet.pk).update(balance_cents=F("balance_cents") - amount)
            LedgerEntry.objects.create(wallet=wallet, amount_cents=-amount, reading=reading, note=f"{minutes} min with {reading.reader.name}")
    log.info("settled reading=%s seconds=%s minutes=%s amount=%s", reading.pk, seconds, minutes, amount)
    return True


def check(reading: Reading, now: float | None = None) -> None:
    """Ends or charges one reading when its time has come."""
    now = timezone.now().timestamp() if now is None else now
    reading.refresh_from_db()
    presences = presences_of(reading)
    state = billing.State(
        created_at=reading.created_at.timestamp(),
        max_minutes=reading.max_minutes,
        ended_at=reading.ended_at.timestamp() if reading.ended_at else None,
        settled=reading.settled_at is not None,
    )
    decision = billing.decide(state, presences, identity_of(reading.client), reader_identity(reading), now)
    if decision.kind == "end":
        end(reading, decision.reason, decision.remove_client)
    elif decision.kind == "settle":
        settle(reading, decision.minutes, seconds_together(reading, presences, state.ended_at))


def sweep() -> None:
    """Looks at every reading that is not charged yet."""
    for reading in Reading.objects.filter(settled_at__isnull=True).select_related("reader", "client"):
        try:
            check(reading)
        except Exception:
            log.exception("sweep failed for reading=%s", reading.pk)


def maybe_sweep() -> None:
    """A sweep at most every 10 seconds per process, from the status polls."""
    if cache.add("readings:sweep", 1, 10):
        sweep()
