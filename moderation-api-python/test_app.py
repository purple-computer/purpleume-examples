# Tests of the routes with a stand-in for the REST client: no purpleUMe account needed.
from types import SimpleNamespace

from fastapi.testclient import TestClient
from purpleume import NotFoundError

import app as server

PASSCODE = "correct-horse-battery"
AUTH = {"authorization": f"Bearer {PASSCODE}"}


class FakeClient:
    """Records the calls the routes make."""

    def __init__(self) -> None:
        self.calls: list = []
        self.moderation = SimpleNamespace(
            get_settings=lambda: self._record("get_settings", raw={"enabled": True, "failMode": "open"}),
            update_settings=lambda **kw: self._record("update_settings", kw, raw={"failMode": kw.get("fail_mode", "open")}),
            list_incidents=lambda **kw: self._incidents(kw),
        )
        self.participants = SimpleNamespace(remove=self._remove)

    def _record(self, name, args=None, **result):
        self.calls.append((name, args))
        return SimpleNamespace(**result)

    def _incidents(self, kw):
        self.calls.append(("list_incidents", kw))
        return SimpleNamespace(data=[SimpleNamespace(raw={"id": "inc_1"})], next_cursor="next")

    def _remove(self, room, identity, *, ban, region):
        self.calls.append(("remove", (room, identity, ban, region)))
        if identity == "gone":
            raise NotFoundError("participant not found", code="not_found", status=404, request_id="req_1")


def make(passcode=PASSCODE):
    fake = FakeClient()
    return fake, TestClient(server.create_app(lambda: fake, passcode))


def test_healthz_answers_without_the_passcode():
    _, c = make()
    assert c.get("/healthz").status_code == 200


def test_every_other_route_needs_the_passcode():
    fake, c = make()
    for method, url in [("GET", "/moderation/settings"), ("PATCH", "/moderation/settings"), ("GET", "/moderation/incidents"), ("DELETE", "/rooms/r/participants/p")]:
        for headers in [{}, {"authorization": "Bearer wrong-passcode-here"}, {"authorization": PASSCODE}]:
            res = c.request(method, url, headers=headers, json={"enabled": True} if method == "PATCH" else None)
            assert res.status_code == 401, (method, url, headers)
            assert res.headers["www-authenticate"] == "Bearer"
    assert fake.calls == []


def test_a_missing_or_short_passcode_is_a_500_that_says_what_to_do():
    for passcode in (None, "short"):
        _, c = make(passcode)
        res = c.get("/moderation/settings", headers={"authorization": "Bearer short"})
        assert res.status_code == 500
        assert "ADMIN_PASSCODE" in res.json()["error"]


def test_a_missing_api_key_secret_is_a_500_that_says_what_to_do(monkeypatch):
    monkeypatch.delenv("PURPLEUME_API_SECRET", raising=False)
    c = TestClient(server.create_app(server.client_from_env(), PASSCODE))
    res = c.get("/moderation/settings", headers=AUTH)
    assert res.status_code == 500
    assert "PURPLEUME_API_SECRET" in res.json()["error"]


def test_reads_and_changes_the_settings():
    fake, c = make()
    assert c.get("/moderation/settings", headers=AUTH).json() == {"enabled": True, "failMode": "open"}
    res = c.patch("/moderation/settings", headers=AUTH, json={"failMode": "closed", "actions": {"sexual": "block"}})
    assert res.status_code == 200
    assert res.json() == {"failMode": "closed"}
    assert fake.calls[1] == ("update_settings", {"fail_mode": "closed", "actions": {"sexual": "block"}})


def test_refuses_settings_it_does_not_know_without_calling_purpleume():
    fake, c = make()
    assert c.patch("/moderation/settings", headers=AUTH, json={"thresholds": {"sexual": 0.1}}).status_code == 400
    res = c.patch("/moderation/settings", headers={**AUTH, "content-type": "application/json"}, content=b"{")
    assert res.status_code == 400
    assert fake.calls == []


def test_lists_incidents_with_the_filters():
    fake, c = make()
    res = c.get("/moderation/incidents?room=lobby&since=2026-12-01T00:00:00Z&limit=10&cursor=abc", headers=AUTH)
    assert res.status_code == 200
    assert res.json() == {"data": [{"id": "inc_1"}], "nextCursor": "next"}
    kw = fake.calls[0][1]
    assert kw["room"] == "lobby" and kw["limit"] == 10 and kw["cursor"] == "abc"
    assert kw["since"].isoformat() == "2026-12-01T00:00:00+00:00"
    assert c.get("/moderation/incidents?room=no%20spaces", headers=AUTH).status_code == 400


def test_removes_and_removes_with_ban():
    fake, c = make()
    assert c.delete("/rooms/lobby/participants/alice", headers=AUTH).status_code == 204
    assert c.delete("/rooms/lobby/participants/bob?ban=true", headers=AUTH).status_code == 204
    assert fake.calls == [("remove", ("lobby", "alice", False, None)), ("remove", ("lobby", "bob", True, None))]


def test_passes_on_purpleumes_error():
    _, c = make()
    res = c.delete("/rooms/lobby/participants/gone", headers=AUTH)
    assert res.status_code == 404
    assert res.json()["error"] == "not_found"
    assert res.json()["requestId"] == "req_1"
