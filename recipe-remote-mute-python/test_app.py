import datetime as dt
import os

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["HOST_PASSCODE"] = "host-passcode-123"
os.environ["ROOM_PASSCODE"] = "room-passcode-123"

import pytest
from fastapi.testclient import TestClient
from purpleume import NotFoundError, Participant, Track, decode_token

import app

client = TestClient(app.app)
MOD = {"authorization": "Bearer host-passcode-123"}


class FakeParticipants:
    def __init__(self):
        self.calls = []
        self.people = []

    def mute(self, room, identity, *, muted=True, sources=None):
        if identity == "gone":
            raise NotFoundError("not found", code="not_found", status=404)
        self.calls.append((room, identity, muted, sources))

    def list_all(self, room):
        if room == "empty":
            raise NotFoundError("not found", code="not_found", status=404)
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
    assert client.get("/healthz").status_code == 200


def test_mute_needs_the_moderator_passcode(fake):
    body = {"identity": "ann", "source": "microphone"}
    assert client.post("/api/rooms/demo/mute", json=body).status_code == 401
    assert client.post("/api/rooms/demo/mute", json=body, headers={"authorization": "Bearer wrong-passcode"}).status_code == 401
    assert fake.participants.calls == []


def test_mute_and_unmute_one_source(fake, logged):
    assert client.post("/api/rooms/demo/mute", json={"identity": "ann", "source": "camera"}, headers=MOD).status_code == 204
    res = client.post("/api/rooms/demo/mute", json={"identity": "ann", "source": "camera", "muted": False}, headers=MOD)
    assert res.status_code == 204
    assert fake.participants.calls == [("demo", "ann", True, ["camera"]), ("demo", "ann", False, ["camera"])]
    assert [(f["action"], f["source"]) for f in logged] == [("mute", "camera"), ("unmute", "camera")]


def test_mute_refuses_an_unknown_source(fake):
    res = client.post("/api/rooms/demo/mute", json={"identity": "ann", "source": "everything"}, headers=MOD)
    assert res.status_code == 422
    assert fake.participants.calls == []


def test_mute_someone_who_left(fake, logged):
    res = client.post("/api/rooms/demo/mute", json={"identity": "gone", "source": "microphone"}, headers=MOD)
    assert res.status_code == 404
    assert logged == []


def test_participants_lists_tracks(fake):
    joined = dt.datetime(2026, 12, 9, tzinfo=dt.timezone.utc)
    tracks = [Track(sid="tr_1", kind="audio", source="microphone", muted=True), Track(sid="tr_2", kind="video", source="camera", muted=False)]
    fake.participants.people = [Participant(sid="pa_1", identity="ann", joined_at=joined, tracks=tracks, name="Ann")]
    res = client.get("/api/rooms/demo/participants", headers=MOD)
    assert res.json() == {
        "participants": [
            {
                "identity": "ann",
                "name": "Ann",
                "tracks": [
                    {"source": "microphone", "kind": "audio", "muted": True},
                    {"source": "camera", "kind": "video", "muted": False},
                ],
            }
        ]
    }
    assert client.get("/api/rooms/empty/participants", headers=MOD).json() == {"participants": []}


def test_token_needs_the_room_passcode(fake):
    assert client.post("/api/token", json={"room": "demo", "name": "Ann", "passcode": "nope"}).status_code == 401


def test_token_has_room_identity_and_grants(fake):
    res = client.post("/api/token", json={"room": "demo", "name": "Ann", "passcode": "room-passcode-123"})
    claims = decode_token(res.json()["token"]).claims
    assert (claims["room"], claims["sub"]) == ("demo", "ann")
    assert claims["grants"] == {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": False}


def test_a_missing_secret_is_reported(monkeypatch):
    monkeypatch.setenv("PURPLEUME_API_SECRET", "")
    res = client.post("/api/token", json={"room": "demo", "name": "Ann", "passcode": "room-passcode-123"})
    assert res.status_code == 500
    assert "PURPLEUME_API_SECRET" in res.json()["error"]
