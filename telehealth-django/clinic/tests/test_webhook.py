"""Deliveries signed as purpleUMe signs them."""

import json
import time

import pytest
from django.test import Client as HttpClient
from purpleume import sign_webhook

from clinic.models import WebhookEvent

from .conftest import WEBHOOK_SECRET

pytestmark = pytest.mark.django_db
URL = "/api/webhooks/purpleume/"


def event(event_id, type_, room, created):
    return {
        "id": event_id,
        "type": type_,
        "created": created,
        "region": "global",
        "project": "prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE",
        "apiVersion": "2026-11-15",
        "data": {"room": {"name": room, "sid": "rm_01JCM4T8Z2Q0V7N3K5R9XB6DYE"}},
    }


def deliver(payload, secret=WEBHOOK_SECRET, signature=None):
    body = json.dumps(payload).encode()
    headers = {"HTTP_PURPLEUME_SIGNATURE": signature if signature is not None else sign_webhook(body, secret)}
    return HttpClient(enforce_csrf_checks=True).post(URL, data=body, content_type="application/json", **headers)


def test_started_and_finished_are_recorded(appointment):
    t = int(time.time())
    assert deliver(event("evt_1", "room.started", appointment.room, t - 600)).status_code == 204
    assert deliver(event("evt_2", "room.finished", appointment.room, t)).status_code == 204
    appointment.refresh_from_db()
    assert int(appointment.room_started_at.timestamp()) == t - 600
    assert int(appointment.room_finished_at.timestamp()) == t


def test_a_repeat_is_skipped(appointment):
    t = int(time.time())
    deliver(event("evt_1", "room.started", appointment.room, t - 600))
    # Same id, different content: the second delivery changes nothing.
    assert deliver(event("evt_1", "room.started", appointment.room, t)).status_code == 204
    appointment.refresh_from_db()
    assert int(appointment.room_started_at.timestamp()) == t - 600
    assert WebhookEvent.objects.count() == 1


def test_wrong_signature_is_refused(appointment):
    payload = event("evt_1", "room.started", appointment.room, int(time.time()))
    assert deliver(payload, secret="whsec_someone_else").status_code == 400
    assert deliver(payload, signature="").status_code == 400
    appointment.refresh_from_db()
    assert appointment.room_started_at is None


def test_changed_body_is_refused(appointment):
    body = json.dumps(event("evt_1", "room.started", appointment.room, int(time.time()))).encode()
    signature = sign_webhook(body, WEBHOOK_SECRET)
    tampered = body.replace(b"evt_1", b"evt_9")
    res = HttpClient().post(URL, data=tampered, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=signature)
    assert res.status_code == 400


def test_other_events_are_accepted_and_ignored(appointment):
    payload = {**event("evt_3", "webhook.test", "", int(time.time())), "data": {"message": "hi"}}
    assert deliver(payload).status_code == 204
    assert not WebhookEvent.objects.exists()


def test_without_the_secret_webhooks_are_refused(settings, appointment):
    settings.PURPLEUME_WEBHOOK_SECRET = ""
    assert deliver(event("evt_1", "room.started", appointment.room, int(time.time()))).status_code == 500
