"""The questions on stage, the votes and the attendance, in the database.

Questions waiting for approval are not here: attendees send them to the
presenters as room messages, and they live in the presenters' pages.
"""

from django.db import models


class StageQuestion(models.Model):
    """A question a presenter put on stage. `key` is "<asker identity>:<question id>"."""

    room = models.CharField(max_length=128)
    key = models.CharField(max_length=80)
    text = models.CharField(max_length=300)
    asker = models.CharField(max_length=40)
    approved_by = models.CharField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["room", "key"], name="on_stage_once")]
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.asker}: {self.text}"

    def as_message(self) -> dict:
        """The payload of the "stage" message, and of GET /api/stage/."""
        return {
            "key": self.key,
            "text": self.text,
            "asker": self.asker,
            "votes": self.votes.count(),
            "at": int(self.created_at.timestamp() * 1000),
        }


class Vote(models.Model):
    """One upvote per identity and question: the unique constraint counts it once."""

    question = models.ForeignKey(StageQuestion, on_delete=models.CASCADE, related_name="votes")
    identity = models.CharField(max_length=40)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["question", "identity"], name="one_vote_each")]


class WebhookEvent(models.Model):
    """Event ids already handled: a delivery can arrive twice."""

    event_id = models.CharField(max_length=64, unique=True)
    type = models.CharField(max_length=64)
    received_at = models.DateTimeField(auto_now_add=True)


class AttendanceEntry(models.Model):
    """participant.joined and participant.left for the webinar room."""

    class Kind(models.TextChoices):
        JOINED = "joined"
        LEFT = "left"

    room = models.CharField(max_length=128)
    identity = models.CharField(max_length=40)
    name = models.CharField(max_length=100, blank=True)
    kind = models.CharField(max_length=6, choices=Kind.choices)
    at = models.DateTimeField()

    class Meta:
        indexes = [models.Index(fields=["room", "at"])]
        verbose_name_plural = "attendance entries"
