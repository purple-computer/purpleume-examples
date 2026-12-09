"""The rules in readings/billing.py, without a database."""

from readings.billing import (
    Presence,
    State,
    billable_minutes,
    decide,
    presence_update,
    together_seconds,
)

C, R = "user-1", "user-2"


def p(sid, identity, joined=None, left=None, hint=None):
    return Presence(sid=sid, identity=identity, joined_at=joined, left_at=left, joined_hint=hint)


def test_minutes_round_up_after_the_free_seconds_and_stop_at_the_cap():
    assert [billable_minutes(s, 10) for s in (0, 29, 30, 60, 61, 120, 121)] == [0, 0, 1, 1, 2, 2, 3]
    assert billable_minutes(3600, 10) == 10


def test_only_the_time_both_were_in_the_room_counts():
    presences = [p("a", C, 100, 400), p("b", R, 160, 700)]
    assert together_seconds(presences, C, R, 1000) == 240


def test_two_connections_of_one_person_count_once():
    presences = [p("a", C, 100, 300), p("a2", C, 200, 500), p("b", R, 100, 500)]
    assert together_seconds(presences, C, R, 1000) == 400


def test_a_connection_still_in_the_room_counts_until_the_cut():
    assert together_seconds([p("a", C, 100), p("b", R, 130)], C, R, 200) == 70


def test_a_left_before_its_joined_uses_the_duration():
    left = presence_update("participant.left", 400, 300)
    assert left == {"left_at": 400, "joined_hint": 100}
    assert together_seconds([p("a", C, **{"left": 400, "hint": 100}), p("b", R, 100, 400)], C, R, 1000) == 300
    # The joined that arrives later sets its own field only.
    assert presence_update("participant.joined", 101, None) == {"joined_at": 101}


def state(**kw):
    return State(**{"created_at": 0, "max_minutes": 5, "ended_at": None, "settled": False, **kw})


def test_the_reading_ends_when_the_balance_is_used_up_and_the_client_is_removed():
    d = decide(state(), [p("a", C, 10), p("b", R, 10)], C, R, 10 + 300)
    assert (d.kind, d.reason, d.remove_client) == ("end", "balance", True)
    assert decide(state(), [p("a", C, 10), p("b", R, 10)], C, R, 10 + 299).kind == "none"


def test_an_empty_room_ends_the_reading_after_two_minutes():
    presences = [p("a", C, 10, 100), p("b", R, 10, 90)]
    assert decide(state(), presences, C, R, 219).kind == "none"
    d = decide(state(), presences, C, R, 220)
    assert (d.kind, d.reason, d.remove_client) == ("end", "empty", False)


def test_nobody_joined():
    assert decide(state(), [], C, R, 1799).kind == "none"
    assert decide(state(), [], C, R, 1800).reason == "no_show"


def test_overtime_closes_a_reading_that_stays_open():
    # The reader stays; the client never comes.
    assert decide(state(), [p("b", R, 10)], C, R, 300 + 1800).reason == "overtime"


def test_after_the_end_it_waits_for_the_last_left_then_charges_until_the_end():
    presences = [p("a", C, 0), p("b", R, 0)]
    ended = state(ended_at=100)
    assert decide(ended, presences, C, R, 120).kind == "none"  # left events still to come
    d = decide(ended, presences, C, R, 160)  # a minute later: charge anyway
    assert (d.kind, d.minutes) == ("settle", 2)
    everyone_out = [p("a", C, 0, 101), p("b", R, 0, 102)]
    assert decide(ended, everyone_out, C, R, 103).minutes == 2  # nothing after the end counts


def test_with_no_events_yet_it_waits_a_minute_before_charging_nothing():
    assert decide(state(ended_at=100), [], C, R, 159).kind == "none"
    d = decide(state(ended_at=100), [], C, R, 160)
    assert (d.kind, d.minutes) == ("settle", 0)


def test_a_settled_reading_is_left_alone():
    assert decide(state(ended_at=10, settled=True), [], C, R, 9999).kind == "none"
