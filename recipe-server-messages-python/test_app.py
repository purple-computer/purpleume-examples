import json
import os

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["HOST_PASSCODE"] = "host-passcode-123"
os.environ["ROOM_PASSCODE"] = "room-passcode-123"

import pytest
from fastapi.testclient import TestClient
from purpleume import Client, NotFoundError, Participant, decode_token

import app
import notify

client = TestClient(app.app)
HOST = {"authorization": "Bearer host-passcode-123"}


class FakeRooms:
    def __init__(self):
        self.sent = []

    def send_message(self, room, payload, *, topic=None, to=None):
        if room == "empty":
            raise NotFoundError("room not found", code="not_found", status=404)
        self.sent.append((room, json.loads(payload), topic, to))


class FakeParticipants:
    def __init__(self):
        self.people = []

    def list_all(self, room):
        if room == "empty":
            raise NotFoundError("room not found", code="not_found", status=404)
        return iter(self.people)


class FakeClient:
    def __init__(self):
        self.rooms = FakeRooms()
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


def test_sending_needs_the_host_passcode(fake):
    assert client.post("/api/rooms/demo/messages", json={"text": "hi"}).status_code == 401
    wrong = {"authorization": "Bearer not-the-passcode"}
    assert client.post("/api/rooms/demo/messages", json={"text": "hi"}, headers=wrong).status_code == 401
    assert client.get("/api/rooms/demo/participants", headers=wrong).status_code == 401
    assert fake.rooms.sent == []


def test_a_notice_to_everyone(fake, logged):
    res = client.post("/api/rooms/demo/messages", json={"text": "  The quiz starts at 3  "}, headers=HOST)
    assert res.status_code == 204
    assert fake.rooms.sent == [("demo", {"text": "The quiz starts at 3", "private": False}, "notice", None)]
    assert logged[0]["action"] == "notice" and logged[0]["to"] == []


def test_a_notice_to_one_person(fake, logged):
    res = client.post("/api/rooms/demo/messages", json={"text": "Your score: 7", "to": ["ann"]}, headers=HOST)
    assert res.status_code == 204
    assert fake.rooms.sent == [("demo", {"text": "Your score: 7", "private": True}, "notice", ["ann"])]


def test_empty_long_and_too_many_recipients_are_refused(fake):
    assert client.post("/api/rooms/demo/messages", json={"text": "   "}, headers=HOST).status_code == 400
    assert client.post("/api/rooms/demo/messages", json={"text": "x" * 501}, headers=HOST).status_code == 400
    many = [f"p{i}" for i in range(17)]
    assert client.post("/api/rooms/demo/messages", json={"text": "hi", "to": many}, headers=HOST).status_code == 400
    assert fake.rooms.sent == []


def test_a_room_nobody_is_in(fake, logged):
    res = client.post("/api/rooms/empty/messages", json={"text": "hi"}, headers=HOST)
    assert res.status_code == 404
    assert "empty" in res.json()["error"]
    assert logged == []


def test_a_bad_identity_is_refused_by_the_sdk_before_any_request(monkeypatch):
    # The real client, with no network: the SDK rejects the identity first.
    real = Client(os.environ["PURPLEUME_API_SECRET"])
    _, access_token = app.purpleume(os.environ["PURPLEUME_API_SECRET"])
    monkeypatch.setattr(app, "sdk", lambda: (real, access_token))
    res = client.post("/api/rooms/demo/messages", json={"text": "hi", "to": ["not an identity!"]}, headers=HOST)
    assert res.status_code == 400


def test_participants_for_the_send_to_list(fake):
    import datetime as dt

    fake.participants.people = [Participant(sid="pa_1", identity="ann", joined_at=dt.datetime.now(dt.timezone.utc), tracks=[], name="Ann")]
    assert client.get("/api/rooms/demo/participants", headers=HOST).json() == {"participants": [{"identity": "ann", "name": "Ann"}]}
    assert client.get("/api/rooms/empty/participants", headers=HOST).json() == {"participants": []}


def test_token_needs_the_room_passcode(fake):
    assert client.post("/api/token", json={"room": "demo", "name": "Ann", "passcode": "nope"}).status_code == 401


def test_token_receives_messages_but_cannot_send(fake):
    res = client.post("/api/token", json={"room": "demo", "name": "Ann Lee", "passcode": "room-passcode-123"})
    assert res.status_code == 200
    claims = decode_token(res.json()["token"]).claims
    assert (claims["room"], claims["sub"], claims["name"]) == ("demo", "ann-lee", "Ann Lee")
    assert claims["exp"] - claims["iat"] == 600
    assert claims["grants"]["message"] is False


def test_a_short_passcode_setting_is_refused(fake, monkeypatch):
    monkeypatch.setenv("HOST_PASSCODE", "short")
    res = client.post("/api/rooms/demo/messages", json={"text": "hi"}, headers={"authorization": "Bearer short"})
    assert res.status_code == 500
    assert fake.rooms.sent == []


def test_notify_script(monkeypatch, capsys):
    fake = FakeClient()
    monkeypatch.setattr(notify, "Client", lambda secret: fake)
    assert notify.main(["demo", "Report ready", "--to", "ann", "--to", "bob"]) == 0
    assert fake.rooms.sent == [("demo", {"text": "Report ready", "private": True}, "notice", ["ann", "bob"])]
    assert notify.main(["empty", "hi"]) == 1
    assert "Nobody to send to" in capsys.readouterr().err
