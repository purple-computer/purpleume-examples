import json
from datetime import timedelta

import pytest
from django.core.cache import cache
from django.test import Client as HttpClient
from django.utils import timezone
from purpleume import NotFoundError, decode_token

from stage import purpleume
from stage.models import STAGE_MAX, Viewer

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
PASSCODE = "host passcode 2026"

pytestmark = pytest.mark.django_db


class FakeParticipants:
    def __init__(self, fail=None):
        self.removed, self.fail = [], fail

    def remove(self, room, identity, **kwargs):
        if self.fail:
            raise self.fail
        self.removed.append((room, identity, kwargs))


@pytest.fixture(autouse=True)
def config(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.HOST_PASSCODE = PASSCODE
    purpleume.reset()
    cache.clear()
    yield
    purpleume.reset()


@pytest.fixture
def fake(monkeypatch):
    fake = FakeParticipants()
    monkeypatch.setattr(purpleume, "rest", lambda: type("C", (), {"participants": fake})())
    return fake


def send(client, path, data=None):
    return client.post(path, json.dumps(data if data is not None else {}), content_type="application/json")


def claims(res):
    assert res.status_code == 200, res.content
    return decode_token(res.json()["token"]).claims


def viewer(name="Ana"):
    client = HttpClient()
    res = send(client, "/api/join", {"name": name})
    assert res.status_code == 200, res.content
    return client, client.session["viewer"]


def host():
    client = HttpClient()
    assert send(client, "/api/host/sign-in", {"passcode": PASSCODE}).status_code == 204
    return client


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_pages(client):
    assert client.get("/").status_code == 200
    assert client.get("/host").status_code == 200
    assert "csrftoken" in client.cookies


# ---- Viewers ----


def test_a_viewer_gets_a_watch_only_token():
    client = HttpClient()
    c = claims(send(client, "/api/join", {"name": "  Ana <b> "}))
    vid = client.session["viewer"]
    assert vid.startswith("v-")
    assert c["sub"] == vid
    assert c["room"] == purpleume.ROOM
    assert c["grants"] == purpleume.WATCH_ONLY.to_dict()
    assert c["grants"]["publish"] is False
    assert c["exp"] - c["iat"] == 600
    assert "moderation" not in c
    assert Viewer.objects.get(id=vid).state == "audience"


def test_the_same_session_keeps_its_identity():
    client, vid = viewer()
    assert claims(send(client, "/api/token"))["sub"] == vid
    assert claims(send(client, "/api/join", {"name": "Ana"}))["sub"] == vid


def test_token_before_joining(client):
    assert send(client, "/api/token").status_code == 404
    assert send(client, "/api/me").status_code == 404
    assert send(client, "/api/hand", {"raised": True}).status_code == 404


def test_get_is_refused(client):
    assert client.get("/api/join").status_code == 405


def test_join_is_limited():
    client, _ = viewer()
    for _ in range(19):
        send(client, "/api/join", {"name": "Ana"})
    assert send(client, "/api/join", {"name": "Ana"}).status_code == 429


def test_raise_and_lower_the_hand():
    client, vid = viewer()
    assert send(client, "/api/hand", {"raised": True}).json() == {"state": "raised"}
    assert send(client, "/api/me").json() == {"state": "raised"}
    # Only true raises the hand.
    assert send(client, "/api/hand", {"raised": "yes"}).json() == {"state": "audience"}


def test_missing_secret(settings):
    settings.PURPLEUME_API_SECRET = ""
    purpleume.reset()
    res = send(HttpClient(), "/api/join", {"name": "Ana"})
    assert res.status_code == 500
    assert "PURPLEUME_API_SECRET" in res.json()["error"]


# ---- The host ----


def test_host_sign_in():
    client = HttpClient()
    assert send(client, "/api/host/stage").status_code == 401
    assert send(client, "/api/host/sign-in", {"passcode": "wrong"}).status_code == 401
    assert send(client, "/api/host/stage").status_code == 401
    assert send(client, "/api/host/sign-in", {"passcode": PASSCODE}).status_code == 204
    assert send(client, "/api/host/stage").json() == {"hands": [], "stage": []}
    assert send(client, "/api/host/sign-out").status_code == 204
    assert send(client, "/api/host/stage").status_code == 401


def test_host_sign_in_is_limited():
    client = HttpClient()
    for _ in range(10):
        send(client, "/api/host/sign-in", {"passcode": "wrong"})
    assert send(client, "/api/host/sign-in", {"passcode": PASSCODE}).status_code == 429


def test_short_host_passcode(settings):
    settings.HOST_PASSCODE = "short"
    res = send(HttpClient(), "/api/host/sign-in", {"passcode": "short"})
    assert res.status_code == 500
    assert "HOST_PASSCODE" in res.json()["error"]


def test_host_tokens():
    client = host()
    c = claims(send(client, "/api/host/token"))
    assert c["sub"] == "host"
    assert c["grants"] == purpleume.ON_STAGE.to_dict()
    assert c["moderation"] is True
    whip = send(client, "/api/host/whip").json()
    assert whip["server"] == purpleume.WHIP_URL
    w = decode_token(whip["token"]).claims
    assert w["sub"] == "studio"
    assert w["grants"]["subscribe"] is False
    assert w["moderation"] is True
    assert w["exp"] - w["iat"] == whip["hours"] * 3600


def test_host_actions_need_the_host():
    _, vid = viewer()
    for path in ["/api/host/token", "/api/host/whip", "/api/host/bring", "/api/host/send-back"]:
        assert send(HttpClient(), path, {"viewer": vid}).status_code == 401


# ---- On stage and back ----


def test_bring_on_stage_and_send_back(fake):
    client, vid = viewer("Ana")
    h = host()
    # The hand must be up.
    assert send(h, "/api/host/bring", {"viewer": vid}).status_code == 409
    send(client, "/api/hand", {"raised": True})
    assert send(h, "/api/host/stage").json()["hands"] == [{"id": vid, "name": "Ana", "identity": None}]
    assert send(h, "/api/host/bring", {"viewer": vid}).status_code == 204

    assert send(client, "/api/me").json() == {"state": "stage"}
    res = send(client, "/api/token")
    assert res.json()["state"] == "stage"
    c = claims(res)
    stage_identity = c["sub"]
    assert stage_identity.startswith(f"{vid}.stage-")
    assert c["grants"] == purpleume.ON_STAGE.to_dict()
    assert c["moderation"] is True
    assert send(h, "/api/host/stage").json()["stage"] == [{"id": vid, "name": "Ana", "identity": stage_identity}]

    assert send(h, "/api/host/send-back", {"viewer": vid}).status_code == 204
    # Removed with a ban, so the stage token the page holds is of no use.
    assert fake.removed == [(purpleume.ROOM, stage_identity, {"ban": True})]
    c = claims(send(client, "/api/token"))
    assert c["sub"] == vid
    assert c["grants"]["publish"] is False


def test_each_turn_gets_a_new_identity(fake):
    client, vid = viewer()
    h = host()
    seen = set()
    for _ in range(2):
        send(client, "/api/hand", {"raised": True})
        send(h, "/api/host/bring", {"viewer": vid})
        seen.add(claims(send(client, "/api/token"))["sub"])
        send(client, "/api/leave-stage")
    assert len(seen) == 2


def test_the_stage_is_full(fake):
    h = host()
    for i in range(STAGE_MAX):
        c, vid = viewer(f"Guest {i}")
        send(c, "/api/hand", {"raised": True})
        assert send(h, "/api/host/bring", {"viewer": vid}).status_code == 204
    c, vid = viewer("One more")
    send(c, "/api/hand", {"raised": True})
    res = send(h, "/api/host/bring", {"viewer": vid})
    assert res.status_code == 409
    assert res.json()["error"] == "the stage is full"


def test_a_closed_page_drops_its_hand(fake):
    client, vid = viewer()
    send(client, "/api/hand", {"raised": True})
    Viewer.objects.filter(id=vid).update(seen=timezone.now() - timedelta(seconds=30))
    h = host()
    assert send(h, "/api/host/stage").json()["hands"] == []
    assert send(h, "/api/host/bring", {"viewer": vid}).status_code == 409


def test_leave_the_stage_when_already_gone(monkeypatch):
    fake = FakeParticipants(fail=NotFoundError("not in the room", code="not_found"))
    monkeypatch.setattr(purpleume, "rest", lambda: type("C", (), {"participants": fake})())
    client, vid = viewer()
    send(client, "/api/hand", {"raised": True})
    send(host(), "/api/host/bring", {"viewer": vid})
    assert send(client, "/api/leave-stage").status_code == 204
    assert Viewer.objects.get(id=vid).state == "audience"


def test_send_back_someone_not_on_stage(fake):
    _, vid = viewer()
    assert send(host(), "/api/host/send-back", {"viewer": vid}).status_code == 204
    assert fake.removed == []
    assert send(host(), "/api/host/send-back", {"viewer": "x"}).status_code == 400


def test_a_viewer_on_stage_keeps_the_stage_when_lowering():
    client, vid = viewer()
    send(client, "/api/hand", {"raised": True})
    send(host(), "/api/host/bring", {"viewer": vid})
    assert send(client, "/api/hand", {"raised": False}).json() == {"state": "stage"}
