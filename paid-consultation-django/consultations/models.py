import uuid

from django.db import models, transaction
from django.db.models import Q


def new_room_name() -> str:
    return f"consultation-{uuid.uuid4()}"


class Slot(models.Model):
    """A time the consultant offers."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4)
    start = models.DateTimeField()
    end = models.DateTimeField()
    price = models.PositiveIntegerField()  # in cents
    # The booking that holds or owns the slot, if any.
    holder = models.ForeignKey("Booking", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["start"]

    def __str__(self):
        return f"{self.start:%Y-%m-%d %H:%M} UTC"

    def held(self, now) -> bool:
        return self.holder is not None and self.holder.holds_slot(now)


class Booking(models.Model):
    class Status(models.TextChoices):
        # The client is in Stripe Checkout and the slot is held for them.
        PENDING = "pending"
        # Stripe said so in a verified webhook. Nothing else makes a booking paid.
        PAID = "paid"
        # The Checkout Session expired without payment; the slot is free again.
        EXPIRED = "expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4)
    slot = models.ForeignKey(Slot, null=True, on_delete=models.SET_NULL, related_name="bookings")
    # Copied from the slot, so the booking keeps them.
    start = models.DateTimeField()
    end = models.DateTimeField()
    price = models.PositiveIntegerField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    # The random id in the client's Django session.
    client_id = models.CharField(max_length=40)
    # Shown to the consultant. Typed by the client.
    client_name = models.CharField(max_length=60)
    # A pending booking holds its slot until then.
    hold_until = models.DateTimeField()
    checkout_session_id = models.CharField(max_length=255, blank=True)
    checkout_url = models.URLField(max_length=2000, blank=True)
    # The room of this booking, made by the server.
    room = models.CharField(max_length=60, unique=True, default=new_room_name)
    # True once the room was closed after the end.
    closed = models.BooleanField(default=False)

    def __str__(self):
        return f"{self.client_name}, {self.start:%Y-%m-%d %H:%M} UTC"

    def holds_slot(self, now) -> bool:
        return self.status == self.Status.PAID or (self.status == self.Status.PENDING and self.hold_until > now)


class StripeEvent(models.Model):
    """Stripe events already applied, so that a repeated delivery is skipped."""

    id = models.CharField(primary_key=True, max_length=255)
    received_at = models.DateTimeField(auto_now_add=True)


# ---- The steps that must not interleave. Each runs in one transaction; with
# SQLite's IMMEDIATE transactions (config/settings.py) writers queue up. ----


def add_slot(start, end, price) -> Slot | None:
    """Adds a slot, unless it overlaps another one."""
    with transaction.atomic():
        if Slot.objects.filter(start__lt=end, end__gt=start).exists():
            return None
        return Slot.objects.create(start=start, end=end, price=price)


def delete_slot(slot_id, now) -> str:
    """Removes a slot that nobody holds or paid for. "ok", "booked" or "missing"."""
    with transaction.atomic():
        slot = Slot.objects.select_related("holder").filter(id=slot_id).first()
        if slot is None:
            return "missing"
        if slot.held(now):
            return "booked"
        slot.delete()
        return "ok"


def hold(slot_id, now, **fields) -> tuple[str, Booking | None]:
    """Saves a new pending booking and gives it the slot, in one step, unless
    another booking is paid or still held for the slot."""
    with transaction.atomic():
        slot = Slot.objects.select_for_update().select_related("holder").filter(id=slot_id, start__gt=now).first()
        if slot is None:
            return "missing", None
        if slot.held(now):
            return "taken", None
        booking = Booking.objects.create(slot=slot, start=slot.start, end=slot.end, price=slot.price, **fields)
        slot.holder = booking
        slot.save(update_fields=["holder"])
        return "ok", booking


def mark_paid(booking_id, session_id, now) -> str:
    """Called from the verified checkout.session.completed webhook only. Safe
    to call twice. "conflict" when someone else owns the slot by now (cannot
    happen while the hold outlasts the Checkout Session; refund if it does)."""
    with transaction.atomic():
        booking = Booking.objects.filter(id=booking_id).first() if _is_uuid(booking_id) else None
        if booking is None or not session_id or booking.checkout_session_id != session_id:
            return "missing"
        if booking.status == Booking.Status.PAID:
            return "already"
        slot = Slot.objects.select_related("holder").filter(id=booking.slot_id).first()
        if slot is None or (slot.holder_id not in (None, booking.id) and slot.held(now)):
            return "conflict"
        booking.status = Booking.Status.PAID
        booking.save(update_fields=["status"])
        slot.holder = booking
        slot.save(update_fields=["holder"])
        return "paid"


def release(booking_id, session_id) -> None:
    """A pending booking whose Checkout Session expired (or could not be
    created: session_id empty): the slot is free again."""
    with transaction.atomic():
        booking = Booking.objects.filter(id=booking_id, status=Booking.Status.PENDING).first() if _is_uuid(booking_id) else None
        if booking is None or booking.checkout_session_id != (session_id or ""):
            return
        booking.status = Booking.Status.EXPIRED
        booking.save(update_fields=["status"])
        Slot.objects.filter(id=booking.slot_id, holder=booking).update(holder=None)


def due_to_close(now):
    """Paid bookings that have ended and whose room is not closed yet."""
    return Booking.objects.filter(Q(status=Booking.Status.PAID) & Q(closed=False) & Q(end__lte=now))


def _is_uuid(value) -> bool:
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False
