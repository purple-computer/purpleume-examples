import re
import secrets
import uuid
from datetime import timedelta

from django.db import models
from django.utils import timezone

# How long a class, and the sessions that belong to it, last.
CLASS_LIFETIME = timedelta(hours=6)

# Letters and digits that are hard to mix up when read aloud or copied.
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_RE = re.compile(r"^[A-HJ-NP-Z2-9]{6}$")

# The teacher's identity. One teacher per class, and one room per class.
TEACHER_IDENTITY = "teacher"


def new_class_code() -> str:
    """A class code to give to students, like "K7MQ2D"."""
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))


def new_room_name() -> str:
    return f"class-{uuid.uuid4()}"


def new_student_identity() -> str:
    """A student's identity in the room. Everyone in the class can see it, so
    it is not the session key."""
    return f"s-{uuid.uuid4()}"


class ClassroomQuerySet(models.QuerySet):
    def live(self):
        return self.filter(started_at__gt=timezone.now() - CLASS_LIFETIME)


class Classroom(models.Model):
    """A class the teacher started. The code and the room name come from the server."""

    code = models.CharField(primary_key=True, max_length=6)
    room = models.CharField(max_length=60, unique=True, default=new_room_name)
    started_at = models.DateTimeField(default=timezone.now)

    objects = ClassroomQuerySet.as_manager()

    def __str__(self):
        return self.code

    @classmethod
    def live_or_none(cls, code) -> "Classroom | None":
        if not isinstance(code, str) or not CODE_RE.match(code):
            return None
        return cls.objects.live().filter(code=code).first()


def remove_ended() -> None:
    Classroom.objects.filter(started_at__lte=timezone.now() - CLASS_LIFETIME).delete()


class Student(models.Model):
    """A student of a class, and whether the teacher lets them speak."""

    identity = models.CharField(primary_key=True, max_length=40, default=new_student_identity)
    classroom = models.ForeignKey(Classroom, on_delete=models.CASCADE, related_name="students")
    name = models.CharField(max_length=40)
    allowed = models.BooleanField(default=False)
    joined_at = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return self.name
