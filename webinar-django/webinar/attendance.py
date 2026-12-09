"""The attendance report, from participant.joined and participant.left."""

from dataclasses import dataclass
from datetime import datetime

from .models import AttendanceEntry


@dataclass
class Attendee:
    identity: str
    name: str
    first_joined: datetime
    last_left: datetime | None
    seconds: int  # in the room, over every visit that has ended
    present: bool  # still in the room as far as the events say

    @property
    def minutes(self) -> int:
        return round(self.seconds / 60)


def summarize(entries) -> list[Attendee]:
    """Who came, when, and for how long. Events can arrive out of order, so
    they are sorted first (a join before a leave at the same second)."""
    people: dict[str, Attendee] = {}
    since: dict[str, datetime | None] = {}
    for e in sorted(entries, key=lambda e: (e.at, 0 if e.kind == AttendanceEntry.Kind.JOINED else 1)):
        p = people.setdefault(e.identity, Attendee(e.identity, e.name, e.at, None, 0, False))
        if e.name:
            p.name = e.name
        if e.kind == AttendanceEntry.Kind.JOINED:
            since[e.identity] = e.at
            p.present = True
        else:
            if since.get(e.identity) is not None:
                p.seconds += int((e.at - since[e.identity]).total_seconds())
            since[e.identity] = None
            p.present = False
            p.last_left = e.at
    return list(people.values())
