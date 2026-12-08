import datetime as dt
import json
import os

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["PURPLEUME_WEBHOOK_SECRET"] = "whsec_test"
os.environ["HOST_PASSCODE"] = "host-passcode-123"
os.environ["ROOM_PASSCODE"] = "room-passcode-123"

import pytest
from fastapi.testclient import TestClient
from purpleume import NotFoundError, Participant, decode_token, sign_webhook

import app

client = TestClient(app.app)
HOST = {"authorization": "Bearer host-passcode-123"}


class FakeParticipants:
    def __init__(self):
        self.removed = []
        self.people = []

    def remove(self, room, identity, *, ban=False):
        if identity == "gone":
            raise NotFoundError("not found", code="not_found", status=404)
        self.removed.append((room, identity, ban))

    def list_all(self, room):
        return iter(self.people)


class FakeClient:
    def __init__(self):
        self.participants = FakeParticipants()


@pytest.fixture
def fake(monkeypatch):
    fake = FakeClient()
    _, access_token = app.purpleume(os.environ["PURPLEUME_API_SECRET"])
    monkeypatch.setattr(app, "sdk", lambda: (fake, access_token))
    return fake


@pytest.fixture
def logged(monkeypatch):
    lines = []
    monkeypatch.setattr(app, "audit", lambda **fields: lines.append(fields))
    return lines


def test_healthz():
    assert client.get("/healthz").json() == {"ok": True}


def test_remove_needs_the_host_passcode(fake):
    assert client.post("/api/rooms/demo/remove", json={"identity": "ann"}).status_code == 401
    wrong = {"authorization": "Bearer not-the-passcode"}
    assert client.post("/api/rooms/demo/remove", json={"identity": "ann"}, headers=wrong).status_code == 401
    assert fake.participants.removed == []


def test_remove_and_ban_call_the_api_and_log(fake, logged):
    assert client.post("/api/rooms/demo/remove", json={"identity": "ann"}, headers=HOST).status_code == 204
    assert client.post("/api/rooms/demo/remove", json={"identity": "bob", "ban": True}, headers=HOST).status_code == 204
    assert fake.participants.removed == [("demo", "ann", False), ("demo", "bob", True)]
    assert [(f["action"], f["identity"]) for f in logged] == [("remove", "ann"), ("ban", "bob")]


def test_remove_someone_who_left(fake, logged):
    res = client.post("/api/rooms/demo/remove", json={"identity": "gone"}, headers=HOST)
    assert res.status_code == 404
    assert res.json() == {"error": "Not in the room any more"}
    assert logged == []


def test_participants_lists_who_is_there(fake):
    fake.participants.people = [
        Participant(sid="pa_1", identity="ann", joined_at=dt.datetime(2026, 12, 9, tzinfo=dt.timezone.utc), tracks=[], name="Ann")
    ]
    assert client.get("/api/rooms/demo/participants").status_code == 401
    res = client.get("/api/rooms/demo/participants", headers=HOST)
    assert res.json() == {"participants": [{"identity": "ann", "name": "Ann", "joinedAt": "2026-12-09T00:00:00+00:00"}]}


def test_token_needs_the_room_passcode(fake):
    assert client.post("/api/token", json={"room": "demo", "name": "Ann", "passcode": "nope"}).status_code == 401


def test_token_identity_comes_from_the_name(fake):
    res = client.post("/api/token", json={"room": "demo", "name": "Ann Lee", "passcode": "room-passcode-123"})
    assert res.status_code == 200
    claims = decode_token(res.json()["token"]).claims
    assert (claims["room"], claims["sub"], claims["name"]) == ("demo", "ann-lee", "Ann Lee")
    assert claims["exp"] - claims["iat"] == 600
    assert claims["grants"] == {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": False}


def test_token_rejects_a_bad_room_and_an_empty_name(fake):
    assert client.post("/api/token", json={"room": "no spaces", "name": "Ann", "passcode": "room-passcode-123"}).status_code == 400
    assert client.post("/api/token", json={"room": "demo", "name": "???", "passcode": "room-passcode-123"}).status_code == 400


def test_a_short_passcode_setting_is_refused(fake, monkeypatch):
    monkeypatch.setenv("HOST_PASSCODE", "short")
    res = client.post("/api/rooms/demo/remove", json={"identity": "ann"}, headers={"authorization": "Bearer short"})
    assert res.status_code == 500
    assert fake.participants.removed == []


def post_event(event, secret="whsec_test"):
    body = json.dumps(event).encode()
    return client.post("/webhooks/purpleume", content=body, headers={"purpleume-signature": sign_webhook(body, secret)})


def left(event_id, reason):
    data = {"room": {"name": "demo", "sid": "rm_1"}, "participant": {"sid": "pa_1", "identity": "ann"}, "reason": reason}
    return {"id": event_id, "type": "participant.left", "created": 1, "data": data}


def test_webhook_confirms_a_removal_once(logged):
    assert post_event(left("evt_1", "kicked")).status_code == 204
    assert post_event(left("evt_1", "kicked")).status_code == 204  # a repeated delivery
    assert post_event(left("evt_2", "left")).status_code == 204  # not a removal
    assert logged == [{"action": "removal_confirmed", "room": "demo", "identity": "ann", "reason": "kicked"}]


def test_webhook_rejects_a_bad_signature(logged):
    assert post_event(left("evt_3", "kicked"), secret="whsec_other").status_code == 400
    assert client.post("/webhooks/purpleume", content=b"{}").status_code == 400
    assert logged == []
