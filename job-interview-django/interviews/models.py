import re
import secrets

from django.db import models

CRITERIA = ["Communication", "Problem solving", "Role knowledge", "Collaboration"]
ROOM_RE = re.compile(r"^interview-([0-9a-f]{10})$")


def new_id() -> str:
    return secrets.token_hex(5)


class Interview(models.Model):
    class Recording(models.TextChoices):
        OFF = "off"
        STARTING = "starting"
        RECORDING = "recording"
        DONE = "done"
        FAILED = "failed"

    id = models.CharField(primary_key=True, max_length=10, default=new_id, editable=False)
    candidate_name = models.CharField(max_length=80)
    position = models.CharField(max_length=80)
    created_at = models.DateTimeField(auto_now_add=True)
    # When the candidate agreed to be recorded.
    consent_at = models.DateTimeField(null=True, blank=True)
    recording_state = models.CharField(max_length=10, choices=Recording.choices, default=Recording.OFF)
    recording_files = models.JSONField(default=list, blank=True)
    recording_error = models.TextField(blank=True)
    # Set by the room.finished webhook: no more tokens after that.
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    @property
    def room(self) -> str:
        """interview-<id>: from the record, never from the browser."""
        return f"interview-{self.id}"

    @property
    def candidate_identity(self) -> str:
        """One identity for the candidate, so a second tab replaces the first."""
        return f"candidate-{self.id}"

    @classmethod
    def of_room(cls, room: str):
        m = ROOM_RE.match(room)
        return cls.objects.filter(id=m.group(1)).first() if m else None

    def summary(self) -> list[dict]:
        """The average of each criterion over the interviewers who scored it."""
        cards = list(self.scorecards.all())
        rows = []
        for c in CRITERIA:
            given = [card.scores[c] for card in cards if c in card.scores]
            rows.append({"criterion": c, "average": round(sum(given) / len(given), 1) if given else None, "scores": [card.scores.get(c) for card in cards]})
        return rows

    def __str__(self):
        return f"{self.candidate_name} ({self.position})"


class Scorecard(models.Model):
    """One interviewer's scores (1 to 5 per criterion) and notes."""

    interview = models.ForeignKey(Interview, on_delete=models.CASCADE, related_name="scorecards")
    interviewer = models.CharField(max_length=64)  # the identity: interviewer-<uuid>
    name = models.CharField(max_length=60)
    scores = models.JSONField(default=dict)
    notes = models.TextField(blank=True, max_length=5000)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["interview", "interviewer"], name="one_card_per_interviewer")]
        ordering = ["name"]


class WebhookEvent(models.Model):
    """purpleUMe event ids already applied: deliveries can repeat."""

    id = models.CharField(primary_key=True, max_length=64)
    received_at = models.DateTimeField(auto_now_add=True)
