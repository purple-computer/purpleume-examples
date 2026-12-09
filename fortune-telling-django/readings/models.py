import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


def identity_of(user) -> str:
    """The participant identity of a Django user in purpleUMe rooms."""
    return f"user-{user.pk}"


class Reader(models.Model):
    """A user who gives readings, and the rate they set."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reader")
    specialities = models.CharField(max_length=200, blank=True)
    rate_cents = models.PositiveIntegerField(help_text="Price of a minute, in cents (or yen)")
    # The reader's page says "I am here" every 10 seconds while "Available" is ticked.
    available_until = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return self.name

    @property
    def name(self) -> str:
        return self.user.get_full_name() or self.user.get_username()

    def is_available(self) -> bool:
        return self.available_until is not None and self.available_until > timezone.now()


class Wallet(models.Model):
    """A client's prepaid balance. Changed only together with a LedgerEntry."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="wallet")
    balance_cents = models.IntegerField(default=0)

    def __str__(self):
        return f"{self.user} ({self.balance_cents})"


class Reading(models.Model):
    class End(models.TextChoices):
        BALANCE = "balance"  # the minutes the balance covered are used up
        EMPTY = "empty"  # the room stayed empty for two minutes
        NO_SHOW = "no_show"
        OVERTIME = "overtime"
        BY_CLIENT = "ended_by_client"
        BY_READER = "ended_by_reader"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    client = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="readings")
    reader = models.ForeignKey(Reader, on_delete=models.PROTECT, related_name="readings")
    # Fixed when the reading starts: a later change of rate or balance does not change it.
    rate_cents = models.PositiveIntegerField()
    max_minutes = models.PositiveIntegerField()
    created_at = models.DateTimeField(default=timezone.now)
    ended_at = models.DateTimeField(null=True, blank=True)
    end_reason = models.CharField(max_length=20, choices=End.choices, blank=True)
    settled_at = models.DateTimeField(null=True, blank=True)
    seconds_together = models.PositiveIntegerField(null=True, blank=True)
    charged_minutes = models.PositiveIntegerField(null=True, blank=True)
    charged_cents = models.PositiveIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.client} with {self.reader} ({self.created_at:%Y-%m-%d %H:%M})"

    @property
    def room(self) -> str:
        """The reading's room. The webhook finds the reading from the room name."""
        return f"reading-{self.id}"

    @staticmethod
    def id_from_room(room: str | None) -> uuid.UUID | None:
        if not room or not room.startswith("reading-"):
            return None
        try:
            return uuid.UUID(room.removeprefix("reading-"))
        except ValueError:
            return None

    def role_of(self, user) -> str | None:
        if user.pk == self.client_id:
            return "client"
        if user.pk == self.reader.user_id:
            return "reader"
        return None


class Presence(models.Model):
    """One connection to a reading's room, as purpleUMe's webhooks told it."""

    reading = models.ForeignKey(Reading, on_delete=models.CASCADE, related_name="presences")
    sid = models.CharField(max_length=64)
    identity = models.CharField(max_length=128)
    joined_at = models.FloatField(null=True)
    left_at = models.FloatField(null=True)
    joined_hint = models.FloatField(null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["reading", "sid"], name="one_row_per_connection")]


class LedgerEntry(models.Model):
    """Every change of a balance: a top-up (positive) or a reading (negative)."""

    wallet = models.ForeignKey(Wallet, on_delete=models.PROTECT, related_name="entries")
    amount_cents = models.IntegerField()
    note = models.CharField(max_length=200, blank=True)
    # One charge per reading, whatever happens.
    reading = models.OneToOneField(Reading, null=True, blank=True, on_delete=models.PROTECT, related_name="charge")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]
        verbose_name_plural = "ledger entries"


class ProcessedEvent(models.Model):
    """purpleUMe event ids already handled: a repeated delivery is skipped."""

    id = models.CharField(primary_key=True, max_length=64)
    type = models.CharField(max_length=64)
    received_at = models.DateTimeField(default=timezone.now)
