"""One row per visitor who presses Start video call: the queue and, later,
the record of the call. Staff see them in the admin."""

import uuid

from django.conf import settings
from django.db import models


class SupportCall(models.Model):
    class State(models.TextChoices):
        WAITING = "waiting"  # in the queue
        ACCEPTED = "accepted"  # an agent answered
        ENDED = "ended"  # hung up, cancelled, or the widget stopped asking

    ticket = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # The SHA-256 of the key only the widget holds. The key itself is never stored.
    key_hash = models.CharField(max_length=64)
    name = models.CharField(max_length=40)
    page = models.CharField(max_length=300, blank=True)
    origin = models.CharField(max_length=200)
    state = models.CharField(max_length=10, choices=State.choices, default=State.WAITING)
    agent = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="support_calls")
    created_at = models.DateTimeField(auto_now_add=True)
    # The widget's last request while waiting: a visitor who stops asking has left.
    seen_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["state", "created_at"])]

    @property
    def room(self) -> str:
        """A new room for each visitor. It starts when the first of the two joins."""
        return f"support-{self.ticket}"

    @property
    def visitor_identity(self) -> str:
        return f"visitor-{self.ticket}"

    def __str__(self):
        return f"{self.name} ({self.state})"
