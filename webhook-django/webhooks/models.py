from django.db import models


class WebhookEvent(models.Model):
    """Every event received, once. The unique event id is the de-duplication:
    a retried or resent delivery has the same id and cannot be inserted twice."""

    event_id = models.CharField(max_length=64, unique=True)
    type = models.CharField(max_length=64, db_index=True)
    created = models.DateTimeField(help_text="When purpleUMe created the event")
    received_at = models.DateTimeField(auto_now_add=True)
    via = models.CharField(max_length=16, default="webhook", help_text="webhook or catch-up")
    payload = models.JSONField()

    class Meta:
        ordering = ["-created"]

    def __str__(self) -> str:
        return f"{self.event_id} {self.type}"


class RoomSession(models.Model):
    """One run of a room, from room.started to room.finished. A room that empties
    and is joined again is a new session with a new sid."""

    room_sid = models.CharField(max_length=64, unique=True)
    room_name = models.CharField(max_length=128, db_index=True)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    participant_minutes = models.IntegerField(null=True, blank=True)
    peak_participants = models.IntegerField(null=True, blank=True)

    class Meta:
        ordering = ["-started_at"]

    def __str__(self) -> str:
        return f"{self.room_name} ({self.room_sid})"


class Attendance(models.Model):
    """One participant session in a room, from participant.joined to participant.left."""

    participant_sid = models.CharField(max_length=64, unique=True)
    room_sid = models.CharField(max_length=64, db_index=True)
    room_name = models.CharField(max_length=128, db_index=True)
    identity = models.CharField(max_length=128, db_index=True)
    name = models.CharField(max_length=128, blank=True)
    joined_at = models.DateTimeField(null=True, blank=True)
    left_at = models.DateTimeField(null=True, blank=True)
    leave_reason = models.CharField(max_length=32, blank=True)
    duration_seconds = models.IntegerField(null=True, blank=True)

    class Meta:
        ordering = ["-joined_at"]
        verbose_name_plural = "attendance"

    def __str__(self) -> str:
        return f"{self.identity} in {self.room_name}"


class ModerationFlag(models.Model):
    """A moderation.flagged event, for staff to review in the admin."""

    incident_id = models.CharField(max_length=64, unique=True)
    room_name = models.CharField(max_length=128, db_index=True)
    identity = models.CharField(max_length=128, db_index=True)
    category = models.CharField(max_length=32)
    action = models.CharField(max_length=32)
    score = models.FloatField()
    flagged_at = models.DateTimeField()
    reviewed = models.BooleanField(default=False)

    class Meta:
        ordering = ["-flagged_at"]

    def __str__(self) -> str:
        return f"{self.category} {self.action}: {self.identity} in {self.room_name}"
