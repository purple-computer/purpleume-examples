"""Deliveries signed as purpleUMe signs them."""

import json
import time

import pytest
from django.test import Client as HttpClient
from purpleume import sign_webhook

from chat import matchmaker
from chat.models import Ban

from .conftest import WEBHOOK_SECRET

pytestmark = pytest.mark.django_db
URL = "/api/webhooks/purpleume/"
FLAGGED = "v-" + "f" * 32


def event(type_, data):
    return {
        "id": "evt_01JCM4T8Z2Q0V7N3K5R9XB6DYE",
        "type": type_,
        "created": int(time.time()),
        "region": "global",
        "project": "prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE",
        "apiVersion": "2026-11-15",
        "data": data,
    }


FLAG = event(
    "moderation.flagged",
    {
        "incidentId": "inc_01JCM4T8Z2Q0V7N3K5R9XB6DYE",
        "room": {"name": "random-1", "sid": "rm_01JCM4T8Z2Q0V7N3K5R9XB6DYE"},
        "participant": {"sid": "pa_01JCM4TA1B8F3H6J9M2P5S7VWX", "identity": FLAGGED},
        "track": {"sid": "tr_01JCM4TA1B8F3H6J9M2P5S7VWX", "source": "camera"},
        "category": "sexual",
        "score": 0.97,
        "action": "block",
    },
)


def deliver(payload, secret=WEBHOOK_SECRET, signature=None):
    body = json.dumps(payload).encode()
    headers = {"HTTP_PURPLEUME_SIGNATURE": signature if signature is not None else sign_webhook(body, secret)}
    return HttpClient(enforce_csrf_checks=True).post(URL, data=body, content_type="application/json", **headers)


def test_flagged_participant_is_removed_and_banned(purpleume_rest):
    matchmaker.match(FLAGGED, "198.51.100.5")
    matchmaker.match("v-" + "e" * 32, "198.51.100.6")
    assert deliver(FLAG).status_code == 204
    assert purpleume_rest.removed == [("random-1", FLAGGED, True)]
    assert Ban.objects.filter(key=f"id:{FLAGGED}", reason="moderation").exists()
    assert Ban.objects.filter(key="ip:198.51.100.5").exists()


def test_a_repeat_is_harmless(purpleume_rest):
    assert deliver(FLAG).status_code == 204
    assert deliver(FLAG).status_code == 204
    assert Ban.objects.filter(key=f"id:{FLAGGED}").count() == 1


def test_wrong_signature_is_refused(purpleume_rest):
    assert deliver(FLAG, secret="whsec_someone_else").status_code == 400
    assert deliver(FLAG, signature="").status_code == 400
    assert purpleume_rest.removed == []


def test_changed_body_is_refused(purpleume_rest):
    body = json.dumps(FLAG).encode()
    signature = sign_webhook(body, WEBHOOK_SECRET)
    tampered = body.replace(FLAGGED.encode(), b"v-" + b"0" * 32)
    res = HttpClient().post(URL, data=tampered, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=signature)
    assert res.status_code == 400


def test_other_events_are_accepted(purpleume_rest):
    paused = event("moderation.paused", {"reason": "free_limit"})
    assert deliver(paused).status_code == 204
    assert deliver(event("webhook.test", {})).status_code == 204
    assert purpleume_rest.removed == []


def test_without_the_secret_webhooks_are_refused(settings):
    settings.PURPLEUME_WEBHOOK_SECRET = ""
    assert deliver(FLAG).status_code == 500
