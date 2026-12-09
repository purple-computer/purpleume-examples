import time

from django.core.management.base import BaseCommand

from readings import service


class Command(BaseCommand):
    help = "Ends readings whose time has come and charges the ended ones. --every N repeats it."

    def add_arguments(self, parser):
        parser.add_argument("--every", type=int, default=0, help="seconds between sweeps; 0 runs once")

    def handle(self, *args, every, **options):
        while True:
            service.sweep()
            if not every:
                return
            time.sleep(every)
