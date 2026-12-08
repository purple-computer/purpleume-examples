import json
import os

# A made-up secret in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["PURPLEUME_WEBHOOK_SECRET"] = "whsec_test"

import pytest
from fastapi.testclient import TestClient
from purpleume import decode_token, sign_webhook

import server

local = TestClient(server.app, client=("127.0.0.1", 50000))


def test_token_has_room_identity_and_grants():
    res = local.get("/token", params={"identity": "user-1"})
    assert res.status_code == 200
    claims = decode_token(res.json()["token"]).claims
    assert claims["room"] == "quickstart"
    assert claims["sub"] == "user-1"
    assert claims["exp"] - claims["iat"] == 600
    assert claims["grants"] == {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": False}


def test_token_refuses_other_computers_and_tunnels():
    assert TestClient(server.app, client=("203.0.113.5", 50000)).get("/token?identity=a").status_code == 403
    assert local.get("/token?identity=a", headers={"x-forwarded-for": "203.0.113.5"}).status_code == 403


def test_token_rejects_a_bad_identity():
    assert local.get("/token", params={"identity": "no spaces"}).status_code == 400


def post_event(event: dict, secret: str = "whsec_test"):
    body = json.dumps(event).encode()
    return local.post("/webhooks/purpleume", content=body, headers={"purpleume-signature": sign_webhook(body, secret)})


@pytest.fixture
def logged(monkeypatch):
    lines = []
    monkeypatch.setattr(server.log, "info", lambda *args: lines.append(args))
    return lines


def test_webhook_accepts_a_signed_event_once(logged):
    event = {"id": "evt_1", "type": "webhook.test", "created": 1, "data": {"message": "hello"}}
    assert post_event(event).status_code == 204
    assert post_event(event).status_code == 204  # a repeated delivery is skipped
    assert logged == [("%s", "webhook.test")]


def test_webhook_accepts_unknown_types(logged):
    assert post_event({"id": "evt_2", "type": "something.new", "created": 1, "data": {}}).status_code == 204
    assert logged == [("%s", "something.new")]


def test_webhook_logs_paused_and_resumed_moderation(logged):
    paused = {"account": "acct_1", "reason": "quota", "resumesAt": "2027-01-01T00:00:00Z"}
    assert post_event({"id": "evt_4", "type": "moderation.paused", "created": 1, "data": paused}).status_code == 204
    resumed = {"account": "acct_1", "reason": "quota"}
    assert post_event({"id": "evt_5", "type": "moderation.resumed", "created": 1, "data": resumed}).status_code == 204
    assert logged == [
        ("%s %s, resumes at %s", "moderation.paused", "quota", "2027-01-01T00:00:00+00:00"),
        ("%s %s", "moderation.resumed", "quota"),
    ]


def test_webhook_rejects_a_bad_signature(logged):
    assert post_event({"id": "evt_3", "type": "webhook.test", "data": {}}, secret="whsec_other").status_code == 400
    assert local.post("/webhooks/purpleume", content=b"{}").status_code == 400
    assert logged == []
