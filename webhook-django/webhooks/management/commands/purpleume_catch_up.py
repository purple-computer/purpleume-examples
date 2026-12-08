"""Recovers events the receiver missed, from GET /v1/events.

    python manage.py purpleume_catch_up                    since the newest stored event
    python manage.py purpleume_catch_up --since 2026-12-01T00:00:00Z

An endpoint that is down for about 24 hours, or disabled, does not get those
events later; run this after an outage, or from cron.
"""

from datetime import datetime, timedelta, timezone

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from purpleume import Client

from webhooks.events import record_event
from webhooks.models import WebhookEvent

# Deliveries are not ordered and are retried for about 24 hours, so an event
# older than the newest one stored may still be missing.
MARGIN = timedelta(hours=24)
# Events are kept for 30 days.
MAX_AGE = timedelta(days=30) - timedelta(minutes=1)


class Command(BaseCommand):
    help = "Store and handle the events of the last days that did not arrive by webhook."

    def add_arguments(self, parser):
        parser.add_argument("--since", help="RFC 3339 time; default: 24 hours before the newest stored event")

    def handle(self, *args, since=None, **options):
        if not settings.PURPLEUME_API_SECRET:
            raise CommandError("Set PURPLEUME_API_SECRET (see .env.example).")
        now = datetime.now(timezone.utc)
        if since:
            try:
                start = datetime.fromisoformat(since.replace("Z", "+00:00"))
            except ValueError:
                raise CommandError(f"Not a time: {since}") from None
        else:
            newest = WebhookEvent.objects.order_by("-created").values_list("created", flat=True).first()
            start = (newest - MARGIN) if newest else now - MAX_AGE
        start = max(start, now - MAX_AGE)

        client = self.client()
        listed = handled = 0
        # list_all fetches the pages one after another, oldest event first.
        for event in client.events.list_all(since=start, limit=200):
            listed += 1
            if record_event(event, via="catch-up"):
                handled += 1
        self.stdout.write(f"Since {start.isoformat()}: {listed} events listed, {handled} handled now, {listed - handled} stored before.")

    def client(self) -> Client:
        return Client(settings.PURPLEUME_API_SECRET)
