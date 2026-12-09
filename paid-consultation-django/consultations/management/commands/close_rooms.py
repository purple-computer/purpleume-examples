from django.core.management.base import BaseCommand

from consultations.purpleume import close_ended_rooms


class Command(BaseCommand):
    help = "Closes the rooms of paid consultations whose time is over. Run it from a scheduler."

    def handle(self, *args, **options):
        self.stdout.write(f"closed {close_ended_rooms()} room(s)")
