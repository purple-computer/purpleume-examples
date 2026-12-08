"""When staff delete a Membership, take that person out of the live room at
once. A token they already hold stays valid until its ttl ends, and the
next reconnect is refused by the token view."""

import logging

from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.db.models.signals import post_delete
from django.dispatch import receiver
from purpleume import Client, NotFoundError, PurpleumeError

from .models import Membership, identity_of

log = logging.getLogger(__name__)


def remove_from_room(room_name: str, identity: str) -> None:
    if not settings.PURPLEUME_API_SECRET:
        return
    try:
        Client(settings.PURPLEUME_API_SECRET).participants.remove(room_name, identity)
        log.info("removed %s from %s", identity, room_name)
    except NotFoundError:
        pass  # not in the room right now
    except PurpleumeError as err:
        log.warning("could not remove %s from %s: %s", identity, room_name, err)


@receiver(post_delete, sender=Membership)
def membership_deleted(sender, instance, **kwargs):
    try:
        room_name, identity = instance.room.name, identity_of(instance.user)
    except ObjectDoesNotExist:
        return
    # After the delete is committed, so a rolled-back delete removes nobody.
    transaction.on_commit(lambda: remove_from_room(room_name, identity))
