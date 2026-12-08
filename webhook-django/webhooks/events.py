"""What the receiver does with an event. The same code runs for webhook
deliveries and for events recovered by ``manage.py purpleume_catch_up``."""

import logging

from django.db import IntegrityError, transaction
from purpleume import Event, ModerationFlaggedData, ParticipantEventData, RoomEventData

from .models import Attendance, ModerationFlag, RoomSession, WebhookEvent

log = logging.getLogger("webhooks")


def record_event(event: Event, via: str = "webhook") -> bool:
    """Stores the event and does its work in one transaction. Returns False,
    without doing anything, when the event id was stored before.

    If the work raises, the transaction rolls back, the id is not stored, and
    the view answers 500: purpleUMe delivers the event again later.
    """
    with transaction.atomic():
        try:
            # A savepoint of its own, so a duplicate leaves the outer
            # transaction usable.
            with transaction.atomic():
                WebhookEvent.objects.create(
                    event_id=event.id,
                    type=event.type,
                    created=event.created_at,
                    via=via,
                    payload=dict(event.raw),
                )
        except IntegrityError:
            log.info("duplicate %s, skipped", event.id)
            return False
        handle(event)
    log.info("handled %s %s (%s)", event.id, event.type, via)
    return True


def handle(event: Event) -> None:
    """Keep this quick: it runs before the delivery is answered, and purpleUMe
    waits 10 seconds. Slow work (calling other services, sending e-mail)
    belongs in a task queue such as Celery, started with transaction.on_commit."""
    at = event.created_at
    data = event.data
    # A known type whose data the SDK could not read arrives as
    # UnknownEventData; the isinstance checks keep it in WebhookEvent only.
    if event.type == "room.started" and isinstance(data, RoomEventData):
        RoomSession.objects.update_or_create(
            room_sid=data.room.sid, defaults={"room_name": data.room.name, "started_at": at}
        )
    elif event.type == "room.finished" and isinstance(data, RoomEventData):
        usage = data.usage
        RoomSession.objects.update_or_create(
            room_sid=data.room.sid,
            defaults={
                "room_name": data.room.name,
                "finished_at": at,
                "participant_minutes": usage.participant_minutes if usage else None,
                "peak_participants": usage.peak_participants if usage else None,
            },
        )
    elif event.type == "participant.joined" and isinstance(data, ParticipantEventData):
        # Deliveries are not ordered: participant.left can come first. Each
        # event sets only its own fields, keyed by the participant's session
        # id, so the row ends the same in either order.
        Attendance.objects.update_or_create(
            participant_sid=data.participant.sid,
            defaults={
                "room_sid": data.room.sid,
                "room_name": data.room.name,
                "identity": data.participant.identity,
                "name": data.participant.name or "",
                "joined_at": at,
            },
        )
    elif event.type == "participant.left" and isinstance(data, ParticipantEventData):
        Attendance.objects.update_or_create(
            participant_sid=data.participant.sid,
            defaults={
                "room_sid": data.room.sid,
                "room_name": data.room.name,
                "identity": data.participant.identity,
                "left_at": at,
                "leave_reason": data.reason or "",
                "duration_seconds": data.duration_seconds,
            },
        )
    elif event.type == "moderation.flagged" and isinstance(data, ModerationFlaggedData):
        ModerationFlag.objects.get_or_create(
            incident_id=data.incident_id,
            defaults={
                "room_name": data.room.name,
                "identity": data.participant.identity,
                "category": data.category,
                "action": data.action,
                "score": data.score,
                "flagged_at": at,
            },
        )
        log.warning("moderation.flagged %s %s: %s, %s", data.room.name, data.participant.identity, data.category, data.action)
    # Other types (webhook.test, track.*, usage.free_tier_threshold, and types
    # added later) are kept in WebhookEvent only.

