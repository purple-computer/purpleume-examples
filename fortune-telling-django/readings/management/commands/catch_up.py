import datetime

from django.core.management.base import BaseCommand
from django.utils import timezone

from readings import service


class Command(BaseCommand):
    help = "Applies participant events that did not arrive as webhooks (GET /v1/events), then sweeps."

    def add_arguments(self, parser):
        parser.add_argument("--hours", type=float, default=24, help="how far back to look (events are kept 30 days)")

    def handle(self, *args, hours, **options):
        new = service.catch_up(timezone.now() - datetime.timedelta(hours=hours))
        service.sweep()
        self.stdout.write(f"{new} new participant events applied")
