"""The call flow, the token, reports and the webhook, with a test database.

The purpleUMe REST API is replaced by a fake that records what would be sent;
tokens are signed for real with a test secret (signing needs no network).
"""

import hashlib
import hmac
import json
import time
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.test import Client
from django.utils import timezone
from purpleume import NotFoundError, decode_token

from calls import purpleume as pu
from calls.models import Block, Call, Match, ProcessedEvent, Report

SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
WHSEC = "whsec_test_dating_call_django"

pytestmark = pytest.mark.django_db


class FakeApi:
    """Stands in for purpleume.Client: records removals and closes."""

    def __init__(self):
        self.calls = []
        self.fail_with = None
        outer = self

        class Participants:
            def remove(self, room, identity, *, ban=False, region=None):
                outer.calls.append(("remove", room, identity, ban))
                if outer.fail_with:
                    raise outer.fail_with

        class Rooms:
            def close(self, room, *, region=None):
                outer.calls.append(("close", room))

        self.participants = Participants()
        self.rooms = Rooms()


@pytest.fixture(autouse=True)
def purpleume_settings(settings, monkeypatch):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.PURPLEUME_WEBHOOK_SECRET = WHSEC
    monkeypatch.setattr(pu, "_signer", None)
    fake = FakeApi()
    monkeypatch.setattr(pu, "client", lambda: fake)
    from django.core.cache import cache

    cache.clear()
    return fake


@pytest.fixture
def api(purpleume_settings):
    return purpleume_settings


@pytest.fixture
def alex():
    return get_user_model().objects.get(username="alex")


@pytest.fixture
def sam():
    return get_user_model().objects.get(username="sam")


def browser(user):
    c = Client(enforce_csrf_checks=False)
    c.force_login(user)
    return c


def post(c, path, body=None):
    return c.post(path, data=json.dumps(body or {}), content_type="application/json")


def ring(alex, sam):
    a, s = browser(alex), browser(sam)
    res = post(a, "/api/calls/", {"to": sam.pk})
    assert res.status_code == 200, res.content
    return a, s, res.json()["call"]["id"]


def answered(alex, sam):
    a, s, call_id = ring(alex, sam)
    assert post(s, f"/api/calls/{call_id}/accept/").status_code == 200
    return a, s, call_id


def test_healthz_and_pages(client, alex):
    assert client.get("/healthz").status_code == 200
    assert b"Sign in" in client.get("/").content
    page = browser(alex).get("/").content.decode()
    assert "Sam" in page and "pum_sk_" not in page


def test_the_api_needs_a_signed_in_user(client):
    assert client.get("/api/call/").status_code == 401
    assert post(client, "/api/calls/", {"to": 1}).status_code == 401


def test_csrf_stays_on(alex, sam):
    c = Client(enforce_csrf_checks=True)
    c.force_login(alex)
    assert post(c, "/api/calls/", {"to": sam.pk}).status_code == 403


def test_a_call_rings_for_the_callee_and_only_they_can_answer(alex, sam):
    a, s, call_id = ring(alex, sam)
    seen_by_sam = s.get("/api/call/").json()["call"]
    assert seen_by_sam["state"] == "ringing" and seen_by_sam["direction"] == "incoming"
    assert seen_by_sam["peer"]["name"] == "Alex"
    assert call_id.startswith("call-")
    assert post(a, f"/api/calls/{call_id}/accept/").status_code == 409  # the caller cannot answer
    assert post(s, f"/api/calls/{call_id}/accept/").json()["call"]["state"] == "active"


def test_only_matches_can_be_called(alex):
    stranger = get_user_model().objects.create(username="kim", first_name="Kim")
    assert post(browser(alex), "/api/calls/", {"to": stranger.pk}).status_code == 403
    assert post(browser(alex), "/api/calls/", {"to": alex.pk}).status_code == 403
    assert post(browser(alex), "/api/calls/", {"to": "sam"}).status_code == 403


def test_busy_when_either_is_in_a_call(alex, sam):
    ring(alex, sam)
    res = post(browser(sam), "/api/calls/", {"to": alex.pk})  # calling back at the same moment
    assert res.status_code == 409 and res.json()["error"] == "busy"
    assert Call.objects.count() == 1


def test_a_token_only_for_the_two_people_once_answered(alex, sam):
    a, s, call_id = ring(alex, sam)
    assert post(a, f"/api/calls/{call_id}/token/").status_code == 409  # still ringing
    post(s, f"/api/calls/{call_id}/accept/")
    stranger = get_user_model().objects.create(username="kim")
    assert post(browser(stranger), f"/api/calls/{call_id}/token/").status_code == 404

    token = post(a, f"/api/calls/{call_id}/token/").json()["token"]
    claims = decode_token(token).claims
    assert claims["room"] == call_id
    assert claims["sub"] == f"user-{alex.pk}"
    assert claims["name"] == "Alex"
    assert claims["moderation"] is True
    assert claims["grants"] == {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": False}
    assert claims["exp"] - claims["iat"] == 600


def test_hang_up_cancel_and_decline(alex, sam):
    a, s, call_id = ring(alex, sam)
    assert post(s, f"/api/calls/{call_id}/end/").json()["call"]["reason"] == "declined"
    a, s, call_id = ring(alex, sam)
    assert post(a, f"/api/calls/{call_id}/end/").json()["call"]["reason"] == "canceled"
    a, s, call_id = answered(alex, sam)
    ended = post(s, f"/api/calls/{call_id}/end/").json()["call"]
    assert ended["reason"] == "hung_up" and ended["endedByMe"] is True
    assert a.get("/api/call/").json()["call"]["endedByMe"] is False


def test_missed_and_lost_calls_end_by_themselves(alex, sam):
    a, s, call_id = ring(alex, sam)
    Call.objects.filter(pk=call_id).update(created=timezone.now() - timedelta(seconds=31))
    assert s.get("/api/call/").json()["call"]["reason"] == "missed"

    a, s, call_id = answered(alex, sam)
    Call.objects.filter(pk=call_id).update(caller_seen=timezone.now() - timedelta(seconds=21))
    assert s.get("/api/call/").json()["call"]["reason"] == "lost"
    assert post(s, f"/api/calls/{call_id}/token/").status_code == 409


def test_report_removes_the_peer_with_ban_and_blocks_them(alex, sam, api):
    a, s, call_id = answered(alex, sam)
    assert post(a, f"/api/calls/{call_id}/report/").status_code == 204
    assert api.calls == [("remove", call_id, f"user-{sam.pk}", True)]
    assert Call.objects.get(pk=call_id).reason == "reported"
    assert Report.objects.get().reported == sam
    assert Block.objects.filter(blocker=alex, blocked=sam).exists()
    res = post(s, "/api/calls/", {"to": alex.pk})
    assert res.status_code == 409 and res.json()["error"] == "blocked"


def test_report_when_the_peer_already_left(alex, sam, api):
    a, s, call_id = answered(alex, sam)
    api.fail_with = NotFoundError("the participant is not in the room", code="not_found", status=404)
    assert post(a, f"/api/calls/{call_id}/report/").status_code == 204
    assert Call.objects.get(pk=call_id).reason == "reported"


def test_nobody_outside_the_call_can_report(alex, sam, api):
    _, _, call_id = answered(alex, sam)
    stranger = get_user_model().objects.create(username="kim")
    assert post(browser(stranger), f"/api/calls/{call_id}/report/").status_code == 404
    assert api.calls == []


def test_the_request_limit(alex, sam):
    a = browser(alex)
    codes = [post(a, "/api/calls/call-x/token/").status_code for _ in range(31)]
    assert codes[-1] == 429


# --- webhook ---------------------------------------------------------------


def sign(body: bytes, secret=WHSEC, t=None) -> str:
    t = int(time.time()) if t is None else t
    return f"t={t},v1=" + hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()


def deliver(payload, secret=WHSEC):
    body = json.dumps(payload).encode()
    return Client(raise_request_exception=False).post(
        "/webhooks/purpleume/", data=body, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=sign(body, secret)
    )


def flagged(event_id, room, identity):
    return {
        "id": event_id,
        "type": "moderation.flagged",
        "created": int(time.time()),
        "region": "global",
        "project": "prj_test",
        "apiVersion": "2026-11-15",
        "data": {
            "incidentId": "inc_1",
            "room": {"name": room, "sid": "rm_1"},
            "participant": {"sid": "pa_1", "identity": identity},
            "track": {"sid": "tr_1"},
            "category": "nudity",
            "score": 0.98,
            "action": "block",
        },
    }


def test_webhook_refuses_a_bad_signature(api):
    assert deliver(flagged("evt_1", "call-x", "user-1"), secret="whsec_wrong").status_code == 400
    assert ProcessedEvent.objects.count() == 0


def test_moderation_flagged_ends_the_call_once(alex, sam, api):
    _, _, call_id = answered(alex, sam)
    event = flagged("evt_2", call_id, f"user-{sam.pk}")
    assert deliver(event).status_code == 204
    assert deliver(event).status_code == 204  # the same delivery again
    assert api.calls == [("remove", call_id, f"user-{sam.pk}", True), ("close", call_id)]
    assert Call.objects.get(pk=call_id).reason == "moderation"


def test_a_failed_webhook_is_handled_again_on_retry(alex, sam, api):
    _, _, call_id = answered(alex, sam)
    api.fail_with = RuntimeError("purpleUMe is unreachable")
    event = flagged("evt_3", call_id, f"user-{sam.pk}")
    assert deliver(event).status_code == 500
    assert not ProcessedEvent.objects.filter(pk="evt_3").exists()
    api.fail_with = None
    assert deliver(event).status_code == 204
    assert ProcessedEvent.objects.filter(pk="evt_3").exists()


def test_unknown_events_are_accepted(api):
    event = {"id": "evt_4", "type": "something.new", "created": int(time.time()), "region": None, "project": "p", "apiVersion": "x", "data": {}}
    assert deliver(event).status_code == 204


def test_the_demo_members_are_matched(alex, sam):
    assert Match.exists_between(alex, sam)
