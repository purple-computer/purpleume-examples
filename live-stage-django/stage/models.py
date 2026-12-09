import uuid
from datetime import timedelta

from django.db import models, transaction
from django.utils import timezone

# A raised hand whose page has not asked for this long is dropped: they closed the page.
HAND_TTL = timedelta(seconds=20)
# How many viewers can be on stage at once, besides the host.
STAGE_MAX = 3
# How many raised hands the host sees at most.
HANDS_MAX = 50


def new_stage_identity(viewer_id: str) -> str:
    """A new identity for each turn on stage, so a token from an earlier turn cannot bring them back."""
    return f"{viewer_id}.stage-{uuid.uuid4().hex[:8]}"


class Viewer(models.Model):
    """Someone watching. Their id is their identity in the room while they watch."""

    class State(models.TextChoices):
        AUDIENCE = "audience"
        RAISED = "raised"
        STAGE = "stage"

    id = models.CharField(primary_key=True, max_length=40)  # v-<uuid>, kept in the viewer's session
    name = models.CharField(max_length=40, blank=True)
    state = models.CharField(max_length=10, choices=State.choices, default=State.AUDIENCE)
    stage_identity = models.CharField(max_length=60, blank=True)
    raised_at = models.DateTimeField(null=True, blank=True)
    # When their page last asked the server anything.
    seen = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return self.name or self.id


def touch(viewer_id: str, name: str | None = None) -> Viewer:
    """The viewer as stored, or a new one in the audience. Also notes that their page is still open."""
    viewer, _ = Viewer.objects.get_or_create(id=viewer_id)
    viewer.seen = timezone.now()
    if name is not None:
        viewer.name = name
    viewer.save()
    return viewer


def set_hand(viewer_id: str, raised: bool) -> Viewer:
    """Raises or lowers the hand. A viewer on stage stays on stage."""
    viewer = touch(viewer_id)
    if viewer.state != Viewer.State.STAGE:
        viewer.state = Viewer.State.RAISED if raised else Viewer.State.AUDIENCE
        viewer.raised_at = (viewer.raised_at or timezone.now()) if raised else None
        viewer.save()
    return viewer


def hands_and_stage() -> tuple[list[Viewer], list[Viewer]]:
    """Raised hands, oldest first, of viewers whose page asked lately, and the viewers on stage."""
    fresh = timezone.now() - HAND_TTL
    hands = list(Viewer.objects.filter(state=Viewer.State.RAISED, seen__gte=fresh).order_by("raised_at")[:HANDS_MAX])
    return hands, list(Viewer.objects.filter(state=Viewer.State.STAGE).order_by("name"))


def bring(viewer_id: str) -> str:
    """Moves a viewer whose hand is up to the stage. "ok", "not_raised" or "full"."""
    with transaction.atomic():
        viewer = Viewer.objects.filter(id=viewer_id, state=Viewer.State.RAISED, seen__gte=timezone.now() - HAND_TTL).first()
        if viewer is None:
            return "not_raised"
        if Viewer.objects.filter(state=Viewer.State.STAGE).count() >= STAGE_MAX:
            return "full"
        viewer.state = Viewer.State.STAGE
        viewer.stage_identity = new_stage_identity(viewer.id)
        viewer.raised_at = None
        viewer.save()
    return "ok"


def send_back(viewer_id: str) -> str | None:
    """Back to the audience. The stage identity they had, or None if they were not on stage."""
    with transaction.atomic():
        viewer = Viewer.objects.filter(id=viewer_id, state=Viewer.State.STAGE).first()
        if viewer is None:
            return None
        identity = viewer.stage_identity
        viewer.state, viewer.stage_identity = Viewer.State.AUDIENCE, ""
        viewer.save()
    return identity
