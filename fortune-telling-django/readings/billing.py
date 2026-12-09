"""The rules of a paid reading, without the database or the network, so that
they can be tested: how long the client and the reader were in the room
together (from purpleUMe's participant webhooks), how many minutes that makes,
and what to do with a reading next.

Times are Unix seconds (floats).
"""

import math
from dataclasses import dataclass

#: The first seconds together are free: time to say hello and check the
#: picture and sound. A reading shorter than this costs nothing.
FREE_SECONDS = 30
#: A reading ends this long after the room emptied, unless someone comes back.
EMPTY_END_SECONDS = 2 * 60
#: A reading that nobody joined ends after this.
NO_SHOW_SECONDS = 30 * 60
#: On top of the minutes the balance covers: the longest a reading stays open.
OVERTIME_SECONDS = 30 * 60
#: After a reading ends, wait this long for the last participant.left events
#: before charging, unless they are all in.
SETTLE_WAIT_SECONDS = 60


@dataclass
class Presence:
    """One connection of one participant. A reconnect gets a new sid.

    Each field is set by one kind of event only, so events can arrive in any
    order, and twice, without one undoing another.
    """

    sid: str
    identity: str
    joined_at: float | None = None  # participant.joined: created
    left_at: float | None = None  # participant.left: created
    # participant.left: created minus durationSeconds. The join time while
    # participant.joined has not arrived (deliveries are not ordered).
    joined_hint: float | None = None


def presence_update(event_type: str, created: float, duration_seconds: int | None) -> dict:
    """The fields one participant event sets. The same event sets the same values."""
    if event_type == "participant.joined":
        return {"joined_at": created}
    update = {"left_at": created}
    if duration_seconds is not None and duration_seconds >= 0:
        update["joined_hint"] = created - duration_seconds
    return update


def intervals(presences: list[Presence], identity: str, cut: float) -> list[tuple[float, float]]:
    """When `identity` was in the room, until `cut`, merged: two connections at
    once (a second tab, a reconnect) count once."""
    raw = []
    for p in presences:
        start = p.joined_at if p.joined_at is not None else p.joined_hint
        if p.identity != identity or start is None:
            continue
        end = min(p.left_at if p.left_at is not None else cut, cut)
        if end > start:
            raw.append((start, end))
    merged: list[list[float]] = []
    for s, e in sorted(raw):
        if merged and s <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    return [(s, e) for s, e in merged]


def together_seconds(presences: list[Presence], client: str, reader: str, cut: float) -> int:
    """Seconds during which the client and the reader were both in the room, until `cut`."""
    a, b = intervals(presences, client, cut), intervals(presences, reader, cut)
    total, i, j = 0.0, 0, 0
    while i < len(a) and j < len(b):
        total += max(0.0, min(a[i][1], b[j][1]) - max(a[i][0], b[j][0]))
        if a[i][1] < b[j][1]:
            i += 1
        else:
            j += 1
    return int(total)


def everyone_left(presences: list[Presence]) -> bool:
    return bool(presences) and all(p.left_at is not None for p in presences)


def billable_minutes(seconds: int, max_minutes: int) -> int:
    """Every started minute once past FREE_SECONDS, never more than the balance covered.

    0-29 s -> 0, 30-60 s -> 1, 61-120 s -> 2, ...
    """
    if seconds < FREE_SECONDS:
        return 0
    return min(math.ceil(seconds / 60), max_minutes)


@dataclass
class State:
    """The part of a Reading the rules look at."""

    created_at: float
    max_minutes: int
    ended_at: float | None
    settled: bool


@dataclass
class Decision:
    kind: str  # "none", "end" or "settle"
    reason: str = ""  # for "end": balance, empty, no_show, overtime
    remove_client: bool = False  # for "end": take the client out of the room now
    minutes: int = 0  # for "settle"


def decide(r: State, presences: list[Presence], client: str, reader: str, now: float) -> Decision:
    """What to do with a reading now."""
    if r.settled:
        return Decision("none")
    if r.ended_at is None:
        if together_seconds(presences, client, reader, now) >= r.max_minutes * 60:
            return Decision("end", "balance", remove_client=True)
        if not presences:
            return Decision("end", "no_show") if now - r.created_at >= NO_SHOW_SECONDS else Decision("none")
        if everyone_left(presences) and now - max(p.left_at for p in presences) >= EMPTY_END_SECONDS:
            return Decision("end", "empty")
        if now - r.created_at >= r.max_minutes * 60 + OVERTIME_SECONDS:
            return Decision("end", "overtime", remove_client=True)
        return Decision("none")
    if not everyone_left(presences) and now - r.ended_at < SETTLE_WAIT_SECONDS:
        # Someone's participant.left (or every event, when the webhooks are
        # late) has not arrived yet.
        return Decision("none")
    # Nothing after the end counts: the room was closed then, and an ended
    # reading gets no new token.
    seconds = together_seconds(presences, client, reader, r.ended_at)
    return Decision("settle", minutes=billable_minutes(seconds, r.max_minutes))
