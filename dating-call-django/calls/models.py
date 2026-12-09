"""Matches, calls, blocks, reports, and the ids of webhook events handled."""

import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import models
from django.db.models import Q
from django.utils import timezone

#: How long a call rings before it counts as missed.
RING_SECONDS = 30
#: A person in a call who has not asked about it for this long has left (closed the page).
GONE_SECONDS = 20


def new_call_id() -> str:
    return f"call-{uuid.uuid4()}"


def identity_of(user) -> str:
    """The participant identity in purpleUMe: the user's primary key, the same in every token."""
    return f"user-{user.pk}"


class Match(models.Model):
    """A stand-in for your matching: two users who may call each other."""

    user_a = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    user_b = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    created = models.DateTimeField(default=timezone.now)

    class Meta:
        verbose_name_plural = "matches"

    def __str__(self):
        return f"{self.user_a} and {self.user_b}"

    @staticmethod
    def exists_between(a, b) -> bool:
        return a.pk != b.pk and Match.objects.filter(Q(user_a=a, user_b=b) | Q(user_a=b, user_b=a)).exists()

    @staticmethod
    def matches_of(user):
        ids = Match.objects.filter(Q(user_a=user) | Q(user_b=user)).values_list("user_a", "user_b")
        others = {b if a == user.pk else a for a, b in ids}
        return get_user_model().objects.filter(pk__in=others).order_by("first_name", "username")


class Call(models.Model):
    class State(models.TextChoices):
        RINGING = "ringing"
        ACTIVE = "active"
        ENDED = "ended"

    class Reason(models.TextChoices):
        CANCELED = "canceled", "the caller hung up while it rang"
        DECLINED = "declined", "the person called said no"
        MISSED = "missed", "nobody answered in time"
        HUNG_UP = "hung_up", "one of the two ended the call"
        LOST = "lost", "one of the two closed the page or lost the connection"
        REPORTED = "reported", "one of the two reported the other"
        MODERATION = "moderation", "moderation flagged one of the two"

    #: Also the purpleUMe room name: a new one for every call, made by the server.
    id = models.CharField(primary_key=True, max_length=64, default=new_call_id, editable=False)
    caller = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="calls_made")
    callee = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="calls_received")
    state = models.CharField(max_length=10, choices=State.choices, default=State.RINGING)
    reason = models.CharField(max_length=12, choices=Reason.choices, blank=True)
    ended_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created = models.DateTimeField(default=timezone.now)
    answered_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    # When each of the two last asked about the call: how the server knows they are still there.
    caller_seen = models.DateTimeField(default=timezone.now)
    callee_seen = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created"]
        indexes = [models.Index(fields=["state"])]

    def __str__(self):
        return f"{self.caller} to {self.callee} ({self.state})"

    def peer_of(self, user):
        if user.pk == self.caller_id:
            return self.callee
        if user.pk == self.callee_id:
            return self.caller
        return None

    def expiry(self, now) -> str | None:
        """Whether a call that rings or is active should end now, and why."""
        gone = timedelta(seconds=GONE_SECONDS)
        if self.state == self.State.RINGING:
            if now - self.created > timedelta(seconds=RING_SECONDS):
                return self.Reason.MISSED
            if now - self.caller_seen > gone:
                return self.Reason.CANCELED
            return None
        if self.state == self.State.ACTIVE and (now - self.caller_seen > gone or now - self.callee_seen > gone):
            return self.Reason.LOST
        return None


class Block(models.Model):
    """After a report the two cannot call each other until `until`."""

    blocker = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    blocked = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    until = models.DateTimeField()

    @staticmethod
    def between(a, b, now) -> bool:
        return Block.objects.filter(Q(blocker=a, blocked=b) | Q(blocker=b, blocked=a), until__gt=now).exists()


class Report(models.Model):
    """Kept for staff to review in the Django admin."""

    call = models.ForeignKey(Call, on_delete=models.SET_NULL, null=True, related_name="reports")
    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    reported = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    created = models.DateTimeField(default=timezone.now)
    reviewed = models.BooleanField(default=False)

    class Meta:
        ordering = ["-created"]


class ProcessedEvent(models.Model):
    """Webhook event ids already handled: a delivery can arrive twice."""

    id = models.CharField(primary_key=True, max_length=64)
    type = models.CharField(max_length=64)
    received = models.DateTimeField(default=timezone.now)
