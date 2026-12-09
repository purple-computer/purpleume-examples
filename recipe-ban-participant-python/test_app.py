import json
import os
import time

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["HOST_PASSCODE"] = "host-passcode-123"
for name in ("UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "VERCEL"):
    os.environ.pop(name, None)

import pytest
from fastapi.testclient import TestClient
from purpleume import NotFoundError, decode_token

import app


class FakeParticipants:
    def __init__(self):
        self.removed = []

    def remove(self, room, identity, *, ban=False):
        if identity == "user-gone":
            raise NotFoundError("not found", code="not_found", status=404)
        self.removed.append((room, identity, ban))


class FakeClient:
    def __init__(self):
        self.participants = FakeParticipants()


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    app.memory.bans.clear()
    app.tries.clear()
    monkeypatch.setattr(app, "audit", lambda **fields: None)


@pytest.fixture
def fake(monkeypatch):
    fake = FakeClient()
    _, access_token = app.purpleume(os.environ["PURPLEUME_API_SECRET"])
    monkeypatch.setattr(app, "sdk", lambda: (fake, access_token))
    return fake


def browser():
    """A browser of its own: a TestClient keeps the cookie the server sets."""
    return TestClient(app.app)


def join(b, room="lobby", name="Ana", **extra):
    res = b.post("/api/token", json={"room": room, "name": name, **extra})
    return res.status_code, res.json()


def test_healthz():
    assert browser().get("/healthz").json() == {"ok": True}


def test_the_cookie_keeps_the_identity_and_a_forged_one_is_replaced(fake):
    b = browser()
    _, first = join(b)
    _, again = join(b)
    assert first["identity"].startswith("user-") and first["identity"] == again["identity"]
    forged = browser()
    forged.cookies.set(app.COOKIE, first["identity"].removeprefix("user-") + ".forged")
    _, other = join(forged)
    assert other["identity"] != first["identity"]


def test_a_guest_token_and_a_host_token(fake):
    status, guest = join(browser())
    assert status == 200 and guest["role"] == "guest" and "hostKey" not in guest
    claims = decode_token(guest["token"]).claims
    assert (claims["room"], claims["sub"]) == ("lobby", guest["identity"])
    assert claims["exp"] - claims["iat"] == 600
    status, host = join(browser(), passcode="host-passcode-123")
    assert status == 200 and host["role"] == "host" and host["hostKey"]
    assert join(browser(), passcode="wrong-passcode")[0] == 401


def test_passcode_tries_are_limited(fake):
    b = browser()
    for _ in range(5):
        assert join(b, passcode="wrong-passcode")[0] == 401
    assert join(b, passcode="host-passcode-123")[0] == 429


def test_bad_room_and_name_are_refused(fake):
    assert join(browser(), room="No Spaces")[0] == 400
    assert join(browser(), name="")[0] == 400


def test_only_a_host_of_the_room_can_ban(fake):
    _, guest = join(guest_browser := browser())
    host_browser = browser()
    _, host = join(host_browser, passcode="host-passcode-123")
    body = {"room": "lobby", "identity": guest["identity"]}
    # A guest, a host key used from another browser, a key for another room.
    assert guest_browser.post("/api/ban", json={**body, "hostKey": "x"}).status_code == 403
    assert guest_browser.post("/api/ban", json={**body, "hostKey": host["hostKey"]}).status_code == 403
    assert host_browser.post("/api/ban", json={**body, "room": "other-room", "hostKey": host["hostKey"]}).status_code == 403
    assert fake.participants.removed == []


def test_a_ban_removes_with_ban_and_refuses_the_next_token_in_that_room(fake):
    guest_browser, host_browser = browser(), browser()
    _, guest = join(guest_browser)
    _, host = join(host_browser, passcode="host-passcode-123")
    res = host_browser.post("/api/ban", json={"room": "lobby", "hostKey": host["hostKey"], "identity": guest["identity"], "hours": 2})
    assert res.status_code == 200 and res.json()["removed"] is True
    assert fake.participants.removed == [("lobby", guest["identity"], True)]
    status, refused = join(guest_browser)
    assert status == 403 and refused["error"] == "banned" and refused["everywhere"] is False
    assert refused["until"] / 1000 == pytest.approx(time.time() + 7200, abs=5)
    assert join(guest_browser, room="other-room")[0] == 200  # other rooms still work
    # The host cannot ban themselves, and the hours are checked.
    assert host_browser.post("/api/ban", json={"room": "lobby", "hostKey": host["hostKey"], "identity": host["identity"]}).status_code == 400
    assert host_browser.post("/api/ban", json={"room": "lobby", "hostKey": host["hostKey"], "identity": "user-x", "hours": 721}).status_code == 400


def test_a_ban_from_every_room_and_lifting_it(fake):
    guest_browser, host_browser = browser(), browser()
    _, guest = join(guest_browser)
    _, host = join(host_browser, passcode="host-passcode-123")
    key = {"room": "lobby", "hostKey": host["hostKey"]}
    host_browser.post("/api/ban", json={**key, "identity": guest["identity"], "everywhere": True})
    assert join(guest_browser, room="other-room")[0] == 403
    listed = host_browser.post("/api/bans", json=key).json()["bans"]
    assert [(b["room"], b["identity"]) for b in listed] == [("*", guest["identity"])]
    assert host_browser.post("/api/unban", json={**key, "identity": guest["identity"], "everywhere": True}).status_code == 204
    assert join(guest_browser, room="other-room")[0] == 200
    assert host_browser.post("/api/bans", json=key).json()["bans"] == []


def test_someone_who_left_is_still_banned(fake):
    host_browser = browser()
    _, host = join(host_browser, passcode="host-passcode-123")
    res = host_browser.post("/api/ban", json={"room": "lobby", "hostKey": host["hostKey"], "identity": "user-gone"})
    assert res.json()["removed"] is False
    assert app.active_ban("lobby", "user-gone") is not None


def test_expired_bans_drop_out(fake):
    app.memory.put("lobby|user-old", json.dumps({"until": time.time() - 1, "everywhere": False, "reason": "", "by": "h", "at": 0}))
    assert app.active_ban("lobby", "user-old") is None
    host_browser = browser()
    _, host = join(host_browser, passcode="host-passcode-123")
    assert host_browser.post("/api/bans", json={"room": "lobby", "hostKey": host["hostKey"]}).json()["bans"] == []
    assert app.memory.bans == {}


def test_redis_store_sends_upstash_commands(monkeypatch):
    sent = []

    class FakeResponse:
        def __init__(self, result):
            self.body = json.dumps({"result": result}).encode()

        def read(self):
            return self.body

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def urlopen(req, timeout):
        args = json.loads(req.data)
        sent.append((req.full_url, req.get_header("Authorization"), args))
        return FakeResponse({"HGETALL": ["lobby|user-a", "{}"], "HMGET": [None, None]}.get(args[0], 1))

    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "token-1")
    monkeypatch.setattr(app.urllib.request, "urlopen", urlopen)
    store = app.store()
    store.put("lobby|user-a", "{}")
    assert store.get_many(["lobby|user-a", "*|user-a"]) == [None, None]
    assert store.all() == [("lobby|user-a", "{}")]
    store.delete(["lobby|user-a"])
    assert [s[2] for s in sent] == [
        ["HSET", "bans", "lobby|user-a", "{}"],
        ["HMGET", "bans", "lobby|user-a", "*|user-a"],
        ["HGETALL", "bans"],
        ["HDEL", "bans", "lobby|user-a"],
    ]
    assert sent[0][:2] == ("https://example.upstash.io", "Bearer token-1")


def test_vercel_without_redis_says_what_to_add(fake, monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    res = browser().post("/api/token", json={"room": "lobby", "name": "Ana"})
    assert res.status_code == 500 and "Upstash" in res.json()["error"]
