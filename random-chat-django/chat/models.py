"""The queue, the calls, the bans and the reports, in the database.

A visitor is a random id kept in their session ("v-" and 32 hex digits). The
same id is their participant identity in purpleUMe.
"""

from django.db import models


class QueueLock(models.Model):
    """One row. Changing the queue starts with SELECT ... FOR UPDATE on it, so
    two people asking at the same moment are handled one after the other."""


class Ticket(models.Model):
    """A visitor who is waiting, or who was just matched. A ticket whose
    visitor stopped asking (closed the page) is stale after a few seconds."""

    class State(models.TextChoices):
        WAITING = "waiting"
        MATCHED = "matched"

    visitor = models.CharField(max_length=40, primary_key=True)
    state = models.CharField(max_length=10, choices=State.choices)
    room = models.CharField(max_length=128, blank=True)
    peer = models.CharField(max_length=40, blank=True)
    ip = models.CharField(max_length=45, blank=True)
    queued_at = models.DateTimeField()
    seen_at = models.DateTimeField()

    class Meta:
        indexes = [models.Index(fields=["state", "queued_at"])]


class Call(models.Model):
    """The visitor's last match, kept for a while so that it can be reported
    and the SDK can ask for a new token when it reconnects."""

    visitor = models.CharField(max_length=40, primary_key=True)
    room = models.CharField(max_length=128)
    peer = models.CharField(max_length=40)
    peer_ip = models.CharField(max_length=45, blank=True)
    ip = models.CharField(max_length=45, blank=True)
    started_at = models.DateTimeField()


class RecentPair(models.Model):
    """Two people who were just paired are not paired again until `until`."""

    visitor = models.CharField(max_length=40)
    other = models.CharField(max_length=40)
    until = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["visitor", "other"], name="one_recent_pair")]


class Ban(models.Model):
    """Out of matching until `until`: a visitor id ("id:v-...") or an IP address ("ip:...")."""

    key = models.CharField(max_length=60, unique=True)
    reason = models.CharField(max_length=40)
    until = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.key


class Report(models.Model):
    """One visitor reported the person they were talking to. Staff read them in the admin."""

    room = models.CharField(max_length=128)
    reporter = models.CharField(max_length=40)
    reported = models.CharField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.reporter} reported {self.reported}"
