from datetime import timedelta

import pytest
from django.utils import timezone

from chat import matchmaker
from chat.models import Ticket

pytestmark = pytest.mark.django_db

A, B, C = "v-" + "a" * 32, "v-" + "b" * 32, "v-" + "c" * 32


def test_the_first_waits_and_the_second_is_paired():
    assert matchmaker.match(A, "198.51.100.1").status == "waiting"
    second = matchmaker.match(B, "198.51.100.2")
    assert second.status == "matched" and second.peer == A
    first = matchmaker.match(A, "198.51.100.1")
    assert first == matchmaker.MatchResult("matched", second.room, B)
    assert second.room.startswith("random-")


def test_a_third_person_waits_instead_of_joining_the_pair():
    matchmaker.match(A, "")
    matchmaker.match(B, "")
    assert matchmaker.match(C, "").status == "waiting"


def test_both_remember_the_call_for_reports():
    matchmaker.match(A, "198.51.100.1")
    room = matchmaker.match(B, "198.51.100.2").room
    call = matchmaker.current_call(A)
    assert (call.room, call.peer, call.peer_ip, call.ip) == (room, B, "198.51.100.2", "198.51.100.1")
    assert matchmaker.current_call(B).peer == A


def test_people_who_just_talked_are_not_paired_again():
    matchmaker.match(A, "")
    matchmaker.match(B, "")
    matchmaker.leave(A)
    matchmaker.leave(B)
    assert matchmaker.match(A, "").status == "waiting"
    assert matchmaker.match(B, "").status == "waiting"
    assert matchmaker.match(C, "").peer == A


def test_someone_who_stopped_asking_leaves_the_queue():
    matchmaker.match(A, "")
    Ticket.objects.filter(pk=A).update(seen_at=timezone.now() - timedelta(seconds=20))
    assert matchmaker.match(B, "").status == "waiting"
    assert not Ticket.objects.filter(pk=A).exists()


def test_leave_takes_the_visitor_out_of_the_queue():
    matchmaker.match(A, "")
    matchmaker.leave(A)
    assert matchmaker.match(B, "").status == "waiting"


def test_bans_by_id_and_by_ip():
    matchmaker.ban(A, "198.51.100.9", reason="reported")
    assert matchmaker.match(A, "").status == "banned"
    assert matchmaker.match(C, "198.51.100.9").status == "banned"
    assert matchmaker.match(B, "198.51.100.10").status == "waiting"


def test_a_ban_ends():
    matchmaker.ban(A, "", reason="reported", ttl=timedelta(seconds=-1))
    assert matchmaker.match(A, "").status == "waiting"
