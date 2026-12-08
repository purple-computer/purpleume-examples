"""Sends deliveries signed as purpleUMe signs them to the view, with a test database."""

import hashlib
import hmac
import json
import time

import pytest
from django.core.management import call_command
from django.test import Client
from purpleume import Event

from webhooks import events
from webhooks.management.commands import purpleume_catch_up
from webhooks.models import Attendance, ModerationFlag, RoomSession, WebhookEvent

SECRET = "whsec_test_django"
URL = "/webhooks/purpleume"
ROOM = {"name": "standup", "sid": "rm_01JCM4T8Z2Q0V7N3K5R9XB6DYE"}
PARTICIPANT = {"sid": "pa_01JCM4TA1B8F3H6J9M2P5S7VWX", "identity": "user-42", "name": "Aiko"}

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def webhook_secret(settings):
    settings.PURPLEUME_WEBHOOK_SECRET = SECRET
    settings.PURPLEUME_API_SECRET = ""


def event(event_id, type_, data, created=None):
    return {
        "id": event_id,
        "type": type_,
        "created": created or int(time.time()),
        "region": "global",
        "project": "prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE",
        "apiVersion": "2026-11-15",
        "data": data,
    }


def sign(body: bytes, secret=SECRET, t=None) -> str:
    # v1 = hex(HMAC-SHA256(secret, "<t>.<raw body>")), as on the webhooks page.
    t = int(time.time()) if t is None else t
    return f"t={t},v1=" + hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()


def deliver(payload, secret=SECRET, t=None, signature=None):
    body = json.dumps(payload).encode()
    headers = {"HTTP_PURPLEUME_SIGNATURE": signature if signature is not None else sign(body, secret, t)}
    return Client(raise_request_exception=False).post(URL, data=body, content_type="application/json", **headers)


def test_healthz_answers_200(client):
    assert client.get("/healthz").status_code == 200


def test_only_post_is_accepted(client):
    assert client.get(URL).status_code == 405


def test_a_signed_join_is_stored_once_even_when_delivered_twice(caplog):
    payload = event("evt_join_1", "participant.joined", {"room": ROOM, "participant": PARTICIPANT})
    caplog.set_level("INFO", logger="webhooks")
    assert deliver(payload).status_code == 200
    # The retry, with a new timestamp: answered 2xx so the retries stop, not handled again.
    assert deliver(payload, t=int(time.time()) + 1).status_code == 200

    assert WebhookEvent.objects.filter(event_id="evt_join_1").count() == 1
    row = Attendance.objects.get(participant_sid=PARTICIPANT["sid"])
    assert (row.identity, row.name, row.room_name) == ("user-42", "Aiko", "standup")
    assert [r.getMessage() for r in caplog.records].count("handled evt_join_1 participant.joined (webhook)") == 1
    assert "duplicate evt_join_1, skipped" in caplog.text


def test_left_before_joined_ends_in_the_same_row():
    left = event("evt_left", "participant.left", {"room": ROOM, "participant": PARTICIPANT, "reason": "left", "durationSeconds": 61}, created=1794787261)
    joined = event("evt_joined", "participant.joined", {"room": ROOM, "participant": PARTICIPANT}, created=1794787200)
    for payload in (left, joined):
        body = json.dumps(payload).encode()
        res = Client().post(URL, data=body, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=sign(body))
        assert res.status_code == 200
    row = Attendance.objects.get(participant_sid=PARTICIPANT["sid"])
    assert row.joined_at is not None and row.left_at is not None
    assert (row.leave_reason, row.duration_seconds) == ("left", 61)


def test_room_started_and_finished_make_a_session():
    deliver(event("evt_rs", "room.started", {"room": ROOM}))
    deliver(event("evt_rf", "room.finished", {"room": ROOM, "usage": {"durationSeconds": 600, "participantMinutes": 19, "moderationMinutes": 0, "peakParticipants": 2}}))
    session = RoomSession.objects.get(room_sid=ROOM["sid"])
    assert session.started_at and session.finished_at
    assert (session.participant_minutes, session.peak_participants) == (19, 2)


def test_a_flag_is_kept_for_the_admin():
    flagged = {"incidentId": "inc_1", "room": ROOM, "participant": PARTICIPANT, "track": {"sid": "tr_1", "source": "camera"}, "category": "violence", "score": 0.91, "action": "blur", "processedIn": "global"}
    assert deliver(event("evt_flag", "moderation.flagged", flagged)).status_code == 200
    flag = ModerationFlag.objects.get(incident_id="inc_1")
    assert (flag.identity, flag.category, flag.action, flag.reviewed) == ("user-42", "violence", "blur", False)


def test_unknown_and_project_wide_events_are_accepted():
    assert deliver(event("evt_new", "something.new", {"x": 1})).status_code == 200
    test_event = event("evt_test", "webhook.test", {"message": "hello"})
    test_event["region"] = None
    assert deliver(test_event).status_code == 200
    assert set(WebhookEvent.objects.values_list("event_id", flat=True)) == {"evt_new", "evt_test"}


@pytest.mark.parametrize(
    "kwargs",
    [
        {"secret": "whsec_someone_else"},
        {"t": int(time.time()) - 600},
        {"signature": ""},
        {"signature": "t=1,v1=nothex"},
    ],
    ids=["another secret", "10 minutes old", "no signature", "malformed"],
)
def test_a_delivery_that_does_not_verify_is_refused_and_not_stored(kwargs):
    res = deliver(event("evt_forged", "participant.joined", {"room": ROOM, "participant": PARTICIPANT}), **kwargs)
    assert res.status_code == 400
    assert not WebhookEvent.objects.exists() and not Attendance.objects.exists()


def test_a_body_changed_after_signing_is_refused():
    payload = event("evt_changed", "participant.joined", {"room": ROOM, "participant": PARTICIPANT})
    signed = json.dumps(payload).encode()
    reencoded = json.dumps(payload, indent=2).encode()
    res = Client().post(URL, data=reencoded, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=sign(signed))
    assert res.status_code == 400


def test_without_the_signing_secret_deliveries_get_500(settings):
    settings.PURPLEUME_WEBHOOK_SECRET = ""
    assert deliver(event("evt_x", "webhook.test", {"message": "hi"})).status_code == 500


def test_when_the_work_fails_nothing_is_stored_so_the_retry_handles_it(monkeypatch):
    payload = event("evt_fail", "participant.joined", {"room": ROOM, "participant": PARTICIPANT})

    def broken(_event):
        raise RuntimeError("database down")

    monkeypatch.setattr(events, "handle", broken)
    assert deliver(payload).status_code == 500
    assert not WebhookEvent.objects.exists()

    monkeypatch.undo()
    assert deliver(payload).status_code == 200
    assert Attendance.objects.filter(participant_sid=PARTICIPANT["sid"]).exists()


def test_catch_up_stores_what_did_not_arrive_and_skips_what_did(settings, monkeypatch, capsys):
    settings.PURPLEUME_API_SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
    arrived = event("evt_arrived", "room.started", {"room": ROOM})
    missed = event("evt_missed", "participant.joined", {"room": ROOM, "participant": PARTICIPANT})
    deliver(arrived)
    calls = []

    class FakeEvents:
        def list_all(self, *, since=None, limit=None, type=None):
            calls.append(since)
            return iter([Event.from_dict(arrived), Event.from_dict(missed)])

    class FakeClient:
        events = FakeEvents()

    monkeypatch.setattr(purpleume_catch_up.Command, "client", lambda self: FakeClient())
    call_command("purpleume_catch_up")
    assert "2 events listed, 1 handled now, 1 stored before" in capsys.readouterr().out
    assert WebhookEvent.objects.get(event_id="evt_missed").via == "catch-up"
    assert Attendance.objects.filter(participant_sid=PARTICIPANT["sid"]).exists()
    assert calls and calls[0] is not None
