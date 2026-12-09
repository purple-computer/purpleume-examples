import dataclasses
import datetime as dt
import os

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["ADMIN_PASSCODE"] = "admin-passcode-123"

import pytest
from fastapi.testclient import TestClient
from purpleume import NotFoundError, Participant, Room

import app
import sweep

client = TestClient(app.app)
ADMIN = {"authorization": "Bearer admin-passcode-123"}
NOW = dt.datetime(2026, 12, 9, 12, 0, tzinfo=dt.timezone.utc)


def room(name, minutes_ago, count=2):
    return Room(name=name, region="global", sid="rm_" + name, created_at=NOW - dt.timedelta(minutes=minutes_ago), participant_count=count, moderated=False)


class FakeRooms:
    def __init__(self):
        self.open = {}
        self.closed = []

    def list_all(self):
        return iter(self.open.values())

    def get(self, name):
        if name not in self.open:
            raise NotFoundError("not found", code="not_found", status=404)
        return self.open[name]

    def close(self, name):
        if name not in self.open:
            raise NotFoundError("not found", code="not_found", status=404)
        self.closed.append(name)
        del self.open[name]


class FakeParticipants:
    def list_all(self, name):
        return iter([Participant(sid="pa_1", identity="ann", joined_at=NOW, tracks=[], name="Ann")])


class FakeClient:
    def __init__(self):
        self.rooms = FakeRooms()
        self.participants = FakeParticipants()


@pytest.fixture
def fake(monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(app, "client", lambda: fake)
    monkeypatch.setattr(sweep, "client", lambda: fake)
    return fake


@pytest.fixture
def logged(monkeypatch):
    lines = []
    monkeypatch.setattr(app, "audit", lambda **fields: lines.append(fields))
    return lines


def test_healthz():
    assert client.get("/healthz").status_code == 200


def test_every_route_needs_the_passcode(fake):
    fake.rooms.open["a"] = room("a", 5)
    assert client.get("/api/rooms").status_code == 401
    assert client.get("/api/rooms/a").status_code == 401
    assert client.post("/api/rooms/a/close", headers={"authorization": "Bearer wrong-passcode"}).status_code == 401
    assert fake.rooms.closed == []


def test_list_and_get(fake):
    fake.rooms.open["class-1"] = room("class-1", 30, count=3)
    res = client.get("/api/rooms", headers=ADMIN)
    assert res.json() == {"rooms": [{"name": "class-1", "participantCount": 3, "createdAt": "2026-12-09T11:30:00+00:00", "moderated": False}]}
    detail = client.get("/api/rooms/class-1", headers=ADMIN).json()
    assert detail["participants"] == [{"identity": "ann", "name": "Ann", "joinedAt": "2026-12-09T12:00:00+00:00"}]
    assert client.get("/api/rooms/nobody", headers=ADMIN).status_code == 404


def test_close_a_room_and_log_it(fake, logged):
    fake.rooms.open["class-1"] = room("class-1", 30)
    assert client.post("/api/rooms/class-1/close", headers=ADMIN).status_code == 204
    assert fake.rooms.closed == ["class-1"]
    assert logged == [{"action": "close", "room": "class-1", "actor": "admin"}]
    assert client.post("/api/rooms/class-1/close", headers=ADMIN).status_code == 404


def test_a_bad_room_name_is_refused_before_any_request():
    # The real client: it checks the name and raises before sending anything.
    res = client.post("/api/rooms/no%20spaces/close", headers=ADMIN)
    assert res.status_code == 400
    assert "room must be" in res.json()["error"]


def test_stale_rooms_by_prefix_and_age():
    rooms = [room("class-1", 130), room("class-2", 20), room("support-1", 300)]
    stale = app.stale_rooms(rooms, older_than=dt.timedelta(minutes=120), prefix="class-", now=NOW)
    assert [r.name for r in stale] == ["class-1"]


def test_sweep_prints_without_apply_and_closes_with_it(fake, logged, monkeypatch, capsys):
    monkeypatch.setattr(app, "client", lambda: fake)
    # sweep.py reads the clock, so these rooms are made relative to it, not to NOW.
    now = dt.datetime.now(dt.timezone.utc)
    fake.rooms.open = {
        "class-1": dataclasses.replace(room("class-1", 0), created_at=now - dt.timedelta(minutes=200)),
        "class-2": dataclasses.replace(room("class-2", 0), created_at=now - dt.timedelta(minutes=5)),
    }
    assert sweep.main(["--prefix", "class-", "--older-than", "120"]) == 0
    assert "would close class-1" in capsys.readouterr().out
    assert fake.rooms.closed == []
    assert sweep.main(["--prefix", "class-", "--older-than", "120", "--apply"]) == 0
    assert fake.rooms.closed == ["class-1"]
    assert logged == [{"action": "close", "room": "class-1", "actor": "sweep"}]
