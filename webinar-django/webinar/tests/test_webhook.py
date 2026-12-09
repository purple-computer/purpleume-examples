"""Deliveries signed as purpleUMe signs them, and the attendance report."""

import json
import time

import pytest
from django.test import Client as HttpClient
from purpleume import sign_webhook

from webinar.models import AttendanceEntry

from .conftest import ROOM, WEBHOOK_SECRET, attendee, presenter

pytestmark = pytest.mark.django_db
URL = "/api/webhooks/purpleume/"
NOW = int(time.time())


def event(event_id, type_, identity="attendee-0123456789ab", room=ROOM, created=NOW, name="Aiko"):
    data = {
        "room": {"name": room, "sid": "rm_01JCM4T8Z2Q0V7N3K5R9XB6DYE"},
        "participant": {"sid": "pa_01JCM4TA1B8F3H6J9M2P5S7VWX", "identity": identity, "name": name},
    }
    if type_ == "participant.left":
        data |= {"reason": "left", "durationSeconds": 60}
    return {"id": event_id, "type": type_, "created": created, "region": "global", "project": "prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE", "apiVersion": "2026-11-15", "data": data}


def deliver(payload, secret=WEBHOOK_SECRET):
    body = json.dumps(payload).encode()
    return HttpClient(enforce_csrf_checks=True).post(URL, data=body, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=sign_webhook(body, secret))


def test_joins_and_leaves_are_recorded_once():
    assert deliver(event("evt_1", "participant.joined", created=NOW - 600)).status_code == 200
    assert deliver(event("evt_1", "participant.joined", created=NOW - 600)).status_code == 200
    assert deliver(event("evt_2", "participant.left", created=NOW - 300)).status_code == 200
    assert list(AttendanceEntry.objects.values_list("kind", flat=True).order_by("at")) == ["joined", "left"]


def test_other_rooms_are_ignored():
    deliver(event("evt_3", "participant.joined", room="another-room"))
    assert not AttendanceEntry.objects.exists()


def test_wrong_signature_and_changed_body_are_refused():
    assert deliver(event("evt_4", "participant.joined"), secret="whsec_someone_else").status_code == 400
    body = json.dumps(event("evt_5", "participant.joined")).encode()
    signature = sign_webhook(body, WEBHOOK_SECRET)
    res = HttpClient().post(URL, data=body.replace(b"Aiko", b"Eve!"), content_type="application/json", HTTP_PURPLEUME_SIGNATURE=signature)
    assert res.status_code == 400
    assert not AttendanceEntry.objects.exists()


def test_without_the_secret_webhooks_are_refused(settings):
    settings.PURPLEUME_WEBHOOK_SECRET = ""
    assert deliver(event("evt_6", "participant.joined")).status_code == 500


def test_presenters_see_visits_added_up():
    deliver(event("evt_a", "participant.joined", created=NOW - 900))
    deliver(event("evt_b", "participant.left", created=NOW - 600))  # 5 minutes
    deliver(event("evt_c", "participant.left", created=NOW - 60))  # arrives before its join
    deliver(event("evt_d", "participant.joined", created=NOW - 300))  # 4 more minutes
    deliver(event("evt_e", "participant.joined", identity="attendee-bbbbbbbbbbbb", name="Ben"))
    client, _ = presenter()
    page = client.get("/attendance/")
    assert page.status_code == 200
    by_name = {a.name: a for a in page.context["attendees"]}
    assert by_name["Aiko"].minutes == 9 and not by_name["Aiko"].present
    assert by_name["Ben"].present


def test_attendees_cannot_see_attendance():
    assert attendee().get("/attendance/").status_code == 302
