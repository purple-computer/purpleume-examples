"""What your application does with each event, whether it came by webhook or
by the catch-up. Here every handler writes a log line; put your own work in
their place: attendance, session records, notices to staff.

Raise to have the event tried again: by the next catch-up, or by purpleUMe's
retry when it came by webhook. Handlers can run twice for one event (see
store.py), so write them so that a second run changes nothing.
"""

from __future__ import annotations

import logging

from purpleume import Event
from purpleume.events import ModerationFlaggedData, ParticipantEventData, RoomEventData

log = logging.getLogger("events")


def handle_event(event: Event, source: str) -> None:
    fields = {"id": event.id, "type": event.type, "created": event.created_at.isoformat(), "source": source}
    data = event.data
    if isinstance(data, ParticipantEventData):
        fields.update(room=data.room.name, identity=data.participant.identity)
        if event.type == "participant.left":
            fields.update(reason=data.reason, seconds=data.duration_seconds)
    elif isinstance(data, RoomEventData):
        fields["room"] = data.room.name
        if data.usage is not None:
            fields["participantMinutes"] = data.usage.participant_minutes
    elif isinstance(data, ModerationFlaggedData):
        fields.update(room=data.room.name, identity=data.participant.identity, category=data.category)
    # Other types, and types added after this was written, are accepted so
    # that nothing stops on them.
    log.info("event %s", " ".join("%s=%s" % kv for kv in fields.items()))
