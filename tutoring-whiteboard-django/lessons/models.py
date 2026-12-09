import secrets
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone

# How long a lesson's links work: the length of a lesson, with some margin.
LESSON_TTL = timedelta(hours=3)


def new_room_name() -> str:
    return f"lesson-{secrets.token_hex(6)}"


class Lesson(models.Model):
    """A lesson a tutor opened. purpleUMe has no room objects to create: the
    room `room` starts when the first of the two joins with a token for it."""

    room = models.CharField(max_length=64, unique=True, default=new_room_name)
    tutor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="lessons")
    created_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()

    def save(self, *args, **kwargs):
        if self.expires_at is None:
            self.expires_at = self.created_at + LESSON_TTL
        super().save(*args, **kwargs)

    @property
    def is_open(self) -> bool:
        return timezone.now() < self.expires_at

    def __str__(self):
        return f"{self.room} ({self.tutor})"
