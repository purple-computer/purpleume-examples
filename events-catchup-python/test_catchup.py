import json
import os
import time

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["PURPLEUME_WEBHOOK_SECRET"] = "whsec_test_secret_for_the_tests"
os.environ["CRON_SECRET"] = "cron-secret-for-the-tests"
os.environ.pop("UPSTASH_REDIS_REST_URL", None)
os.environ.pop("POLL_INTERVAL", None)

import pytest
from fastapi.testclient import TestClient
from purpleume import Event, sign_webhook
from purpleume.models import Page

import app
import catchup
from store import SQLiteStore, UpstashStore, open_store

# The app's routes read the clock, so the events of the tests are recent ones.
NOW = int(time.time())


def event(n, type_="participant.joined", created=None):
    data = {"room": {"name": "stage", "sid": "RM_1"}, "participant": {"sid": "PA_%d" % n, "identity": "user-%d" % n}}
    if type_.startswith("room."):
        data = {"room": {"name": "stage", "sid": "RM_1"}}
    return {
        "id": "evt_%03d" % n, "type": type_, "created": created or NOW - 3600 + n, "region": "global",
        "project": "PR_1", "apiVersion": "2026-11-01", "data": data,
    }


class FakeEvents:
    """GET /v1/events over a list, two events a page, oldest first."""

    def __init__(self, events, fail_at=None):
        self.events = [Event.from_dict(e) for e in events]
        self.calls = []

    def list(self, *, since=None, cursor=None, limit=None, type=None):
        assert since.tzinfo is not None  # the SDK refuses a naive time or a number
        self.calls.append((since, cursor))
        items = [e for e in self.events if e.created >= since.timestamp()]
        start = int(cursor or 0)
        page = items[start:start + 2]
        more = start + 2 < len(items)
        return Page(data=page, next_cursor=str(start + 2) if more else None)


class FakeClient:
    def __init__(self, events):
        self.events = FakeEvents(events)

    def close(self):
        pass


@pytest.fixture
def store(tmp_path):
    return SQLiteStore(str(tmp_path / "events.db"))


def recorder():
    seen = []
    return seen, lambda ev, source: seen.append((ev.id, source))


def test_first_run_reads_the_last_day_and_follows_the_cursor(store):
    client = FakeClient([event(1), event(2), event(3, "participant.left"), event(4, "room.finished"), event(5)])
    seen, handle = recorder()
    r = catchup.catch_up(client, store, handle=handle, now=NOW)
    assert r.since == NOW - 24 * 3600
    assert (r.pages, r.listed, r.handled) == (3, 5, 5)
    assert [c[1] for c in client.events.calls] == [None, "2", "4"]
    assert [s[0] for s in seen] == ["evt_001", "evt_002", "evt_003", "evt_004", "evt_005"]
    assert r.summary()["handledByType"] == {"participant.joined": 3, "participant.left": 1, "room.finished": 1}
    assert store.position() == NOW - 3600 + 5


def test_next_run_starts_from_the_position_and_handles_nothing_twice(store):
    client = FakeClient([event(1), event(2), event(3)])
    catchup.catch_up(client, store, handle=lambda e, s: None, now=NOW)
    client.events.events.append(Event.from_dict(event(4)))
    seen, handle = recorder()
    r = catchup.catch_up(client, store, handle=handle, now=NOW + 60)
    assert r.since == NOW - 3600 + 3 - catchup.LOOKBACK
    assert r.listed == 4 and r.handled == 1 and seen == [("evt_004", "catch-up")]


def test_a_failing_handler_stops_the_run_and_is_tried_again(store):
    client = FakeClient([event(1), event(2), event(3)])

    def handle(ev, source):
        if ev.id == "evt_002":
            raise RuntimeError("database down")

    with pytest.raises(RuntimeError):
        catchup.catch_up(client, store, handle=handle, now=NOW)
    assert store.position() == NOW - 3600 + 1  # evt_001 only
    seen, handle = recorder()
    r = catchup.catch_up(client, store, handle=handle, now=NOW + 60)
    assert [s[0] for s in seen] == ["evt_002", "evt_003"] and r.handled == 2


def test_since_is_never_older_than_thirty_days(store):
    store.advance(NOW - 40 * 24 * 3600)
    assert catchup.start_time(store, NOW) == NOW - catchup.RETENTION
    assert catchup.parse_since("2026-12-01T00:00:00Z") == 1796083200


def test_forget_drops_old_ids(store):
    store.handle_once("old", NOW - 90000, lambda: None)
    store.handle_once("new", NOW - 60, lambda: None)
    store.forget(NOW - 3600)
    assert store.count() == 1
    assert store.handle_once("new", NOW - 60, lambda: None) is False


class FakeRedis:
    def __init__(self):
        self.data, self.commands = {}, []

    def __call__(self, cmd):
        self.commands.append(cmd)
        op, key = cmd[0], cmd[1]
        if op == "EXISTS":
            return int(key in self.data)
        if op == "GET":
            return self.data.get(key)
        if op == "SET":
            self.data[key] = cmd[2]
            return "OK"
        raise AssertionError(cmd)


def test_upstash_store():
    redis = FakeRedis()
    s = UpstashStore(redis)
    assert s.position() == 0
    ran = []
    assert s.handle_once("evt_1", NOW, lambda: ran.append(1)) is True
    assert s.handle_once("evt_1", NOW, lambda: ran.append(2)) is False
    assert ran == [1]
    assert ["SET", "events-catchup:event:evt_1", str(NOW), "EX", str(31 * 24 * 3600)] in redis.commands
    s.advance(NOW)
    s.advance(NOW - 10)  # never back
    assert s.position() == NOW
    with pytest.raises(RuntimeError):
        s.handle_once("evt_2", NOW, lambda: (_ for _ in ()).throw(RuntimeError("x")))
    assert "events-catchup:event:evt_2" not in redis.data


@pytest.fixture
def web(tmp_path, monkeypatch):
    s = SQLiteStore(str(tmp_path / "web.db"))
    monkeypatch.setattr(app, "store", lambda: s)
    seen = []
    monkeypatch.setattr(catchup, "handle_event", lambda ev, source: seen.append((ev.id, source)))
    return TestClient(app.app), s, seen


def deliver(client, payload, secret="whsec_test_secret_for_the_tests", body=None):
    raw = body if body is not None else json.dumps(payload).encode()
    return client.post("/webhooks/purpleume", content=raw, headers={"purpleume-signature": sign_webhook(raw, secret), "content-type": "application/json"})


def test_webhook_is_verified_and_handled_once(web):
    client, s, seen = web
    assert deliver(client, event(7)).status_code == 204
    assert deliver(client, event(7)).status_code == 204  # a repeated delivery
    assert seen == [("evt_007", "webhook")]
    assert deliver(client, event(8), secret="whsec_another_secret").status_code == 400
    raw = json.dumps(event(9)).encode()
    tampered = client.post("/webhooks/purpleume", content=raw + b" ", headers={"purpleume-signature": sign_webhook(raw, "whsec_test_secret_for_the_tests")})
    assert tampered.status_code == 400
    assert client.post("/webhooks/purpleume", content=raw).status_code == 400  # no signature
    # A webhook does not move the position: an older missed event is still read.
    assert s.position() == 0


def test_event_that_came_by_webhook_is_skipped_by_the_catch_up(web, monkeypatch):
    client, s, seen = web
    deliver(client, event(2))
    fake = FakeClient([event(1), event(2), event(3)])
    r = catchup.catch_up(fake, s, handle=lambda ev, src: seen.append((ev.id, src)), now=NOW)
    assert r.handled == 2
    assert seen == [("evt_002", "webhook"), ("evt_001", "catch-up"), ("evt_003", "catch-up")]


def test_catchup_route_needs_the_cron_secret(web, monkeypatch):
    client, s, _ = web
    fake = FakeClient([event(1)])
    monkeypatch.setattr(app, "client", lambda: fake)
    assert client.get("/api/catchup").status_code == 401
    assert client.get("/api/catchup", headers={"authorization": "Bearer wrong"}).status_code == 401
    r = client.get("/api/catchup", headers={"authorization": "Bearer cron-secret-for-the-tests"})
    assert r.status_code == 200 and r.json()["listed"] == 1
    st = client.get("/api/status").json()
    assert st["remembered"] == 1 and st["lastCatchUp"]["handled"] == 1 and st["webhook"] is True
    assert "stage" not in json.dumps(st)  # counts and times only
    assert client.get("/healthz").json() == {"ok": True}


def test_webhook_route_is_off_without_a_secret(web, monkeypatch):
    client, _, _ = web
    monkeypatch.delenv("PURPLEUME_WEBHOOK_SECRET")
    assert deliver(client, event(1)).status_code == 404


def test_handler_logs_without_failing(caplog):
    import logging

    from handlers import handle_event

    caplog.set_level(logging.INFO)
    for e in [event(1), event(2, "participant.left"), event(3, "room.finished"), event(4, "webhook.test")]:
        handle_event(Event.from_dict(e), "catch-up")
    assert "identity=user-1" in caplog.text and "type=webhook.test" in caplog.text


def test_open_store(tmp_path):
    assert isinstance(open_store({"DATABASE_PATH": str(tmp_path / "a.db")}), SQLiteStore)
    assert isinstance(open_store({"UPSTASH_REDIS_REST_URL": "https://x.upstash.io", "UPSTASH_REDIS_REST_TOKEN": "t"}), UpstashStore)
    with pytest.raises(RuntimeError, match="UPSTASH"):
        open_store({"VERCEL": "1"})
