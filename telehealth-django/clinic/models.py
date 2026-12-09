"""Appointments, and the webhook deliveries already handled."""

import secrets

from django.conf import settings
from django.db import models

CLINICIANS_GROUP = "Clinicians"


def new_room_name() -> str:
    return "visit-" + secrets.token_hex(12)


def new_patient_key() -> str:
    return secrets.token_urlsafe(24)


class Appointment(models.Model):
    """One video visit. Staff create appointments in the Django admin and send
    the patient their link; purpleUMe has no room to create in advance: the
    room `room` starts when the first of the two joins."""

    class Status(models.TextChoices):
        SCHEDULED = "scheduled"  # the link was sent
        WAITING = "waiting"  # the patient checked in and waits in the lobby
        ADMITTED = "admitted"  # the clinician let them in: only now can the patient get a token
        FINISHED = "finished"  # the clinician ended the visit

    patient_name = models.CharField(max_length=100)
    clinician = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="appointments")
    starts_at = models.DateTimeField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SCHEDULED)
    room = models.CharField(max_length=64, unique=True, default=new_room_name, editable=False)
    patient_key = models.CharField(
        max_length=40, unique=True, default=new_patient_key, editable=False, help_text="Part of the patient's link: /visit/<key>/"
    )
    checked_in_at = models.DateTimeField(null=True, blank=True)
    admitted_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    # From the room.started and room.finished webhooks: when the call really ran.
    room_started_at = models.DateTimeField(null=True, blank=True)
    room_finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["starts_at"]

    def __str__(self):
        return f"{self.patient_name} with {self.clinician} at {self.starts_at:%Y-%m-%d %H:%M}"

    def patient_identity(self) -> str:
        return f"patient-{self.pk}"


def clinician_identity(user) -> str:
    return f"clinician-{user.pk}"


class WebhookEvent(models.Model):
    """Event ids already handled: a delivery can arrive twice."""

    event_id = models.CharField(max_length=64, unique=True)
    type = models.CharField(max_length=64)
    received_at = models.DateTimeField(auto_now_add=True)
