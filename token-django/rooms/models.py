from django.conf import settings
from django.core.validators import RegexValidator
from django.db import models


class Room(models.Model):
    """A room of this app. purpleUMe has no room objects to create: a room starts
    when the first participant joins with a token for `name`."""

    class MaxResolution(models.TextChoices):
        AUDIO = "audio", "Audio only"
        HD = "720p", "720p"
        FULL_HD = "1080p", "1080p (Business plan and up)"

    slug = models.SlugField(unique=True, help_text="Part of the page's URL: /rooms/<slug>/")
    name = models.CharField(
        max_length=128,
        unique=True,
        validators=[RegexValidator(r"^[A-Za-z0-9_.:-]{1,128}$", "A-Z a-z 0-9 _ . : - only")],
        help_text="The purpleUMe room name in the tokens",
    )
    title = models.CharField(max_length=100)
    max_resolution = models.CharField(max_length=5, choices=MaxResolution.choices, default=MaxResolution.HD)

    def __str__(self):
        return self.title


class Membership(models.Model):
    """Who may enter which room, and with what role."""

    class Role(models.TextChoices):
        HOST = "host", "Host"
        SPEAKER = "speaker", "Speaker"
        VIEWER = "viewer", "Viewer"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="memberships")
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.VIEWER)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "room"], name="one_membership_per_room")]

    def __str__(self):
        return f"{self.user} in {self.room} ({self.role})"


def identity_of(user) -> str:
    """The participant identity of a user: the same in every token and every reconnect."""
    return f"user-{user.pk}"
