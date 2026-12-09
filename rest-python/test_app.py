import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Made-up values in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["PURPLEUME_API_SECRET"] = SECRET
os.environ["ADMIN_PASSCODE"] = "admin-passcode-123"

import pytest
from fastapi.testclient import TestClient
from purpleume import AccessToken, Client, decode_token

import app
import cli

OK = {"authorization": "Bearer admin-passcode-123"}
ROOM = '{"name":"standup","region":"global","sid":"rm_1","createdAt":"2026-12-09T09:00:00Z","participantCount":2,"moderated":true}'
PEOPLE = '{"data":[{"sid":"pa_1","identity":"aiko","name":"Aiko","joinedAt":"2026-12-09T09:00:01Z","tracks":[{"sid":"tr_1","kind":"audio","source":"microphone","muted":false}]}],"nextCursor":null}'
NOT_FOUND = '{"error":{"code":"not_found","message":"The room is not open."}}'


class FakeAPI(BaseHTTPRequestHandler):
    """Stands in for the purpleUMe REST API and records the calls."""

    calls: list = []

    def handle_one(self):
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length).decode() if length else ""
        FakeAPI.calls.append((self.command, self.path, self.headers.get("authorization"), body))
        route = f"{self.command} {self.path.split('?')[0]}"
        status, out = {
            "GET /v1/rooms": (200, '{"data":[' + ROOM + '],"nextCursor":null}'),
            "GET /v1/rooms/standup": (200, ROOM),
            "GET /v1/rooms/standup/participants": (200, PEOPLE),
            "GET /v1/rooms/empty": (404, NOT_FOUND),
            "DELETE /v1/rooms/empty": (404, NOT_FOUND),
        }.get(route, (204, ""))
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out.encode())

    do_GET = do_POST = do_DELETE = do_PATCH = handle_one

    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def upstream():
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeAPI)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture
def real(upstream, monkeypatch):
    """The real SDK client, talking to the stand-in."""
    FakeAPI.calls = []
    app.failures.clear()
    client = Client(SECRET, base_url=upstream, max_retries=0)
    monkeypatch.setattr(app, "sdk", lambda: (client, AccessToken(SECRET)))
    monkeypatch.setattr(app, "audit", lambda *a, **k: None)
    return client


http = TestClient(app.app)


def test_healthz_without_settings(monkeypatch):
    monkeypatch.delenv("PURPLEUME_API_SECRET")
    monkeypatch.delenv("ADMIN_PASSCODE")
    assert http.get("/healthz").json() == {"ok": True}
    assert http.get("/api/rooms", headers=OK).status_code == 500


def test_every_api_route_needs_the_passcode(real):
    for method, path in [("GET", "/api/rooms"), ("GET", "/api/rooms/standup"), ("DELETE", "/api/rooms/standup"),
                         ("DELETE", "/api/rooms/standup/participants/aiko"), ("POST", "/api/rooms/standup/messages"),
                         ("POST", "/api/rooms/standup/participants/aiko/mute"), ("POST", "/api/tokens")]:
        assert http.request(method, path, headers={"authorization": "Bearer nope"}).status_code == 401, path
    assert FakeAPI.calls == []


def test_lockout_after_ten_wrong_passcodes(real):
    for _ in range(10):
        http.get("/api/rooms", headers={"authorization": "Bearer wrong"})
    assert http.get("/api/rooms", headers=OK).status_code == 429


def test_list_and_get_rooms_with_the_api_key(real):
    rooms = http.get("/api/rooms", headers=OK).json()["rooms"]
    assert rooms == [{"name": "standup", "region": "global", "participantCount": 2, "createdAt": "2026-12-09T09:00:00+00:00", "moderated": True}]
    assert FakeAPI.calls[0][2] == f"Bearer {SECRET}"
    body = http.get("/api/rooms/standup", headers=OK).json()
    assert body["participants"] == [{"identity": "aiko", "name": "Aiko", "joinedAt": "2026-12-09T09:00:01+00:00",
                                     "tracks": [{"sid": "tr_1", "kind": "audio", "source": "microphone", "muted": False}]}]


def test_not_found_is_passed_on(real):
    res = http.get("/api/rooms/empty", headers=OK)
    assert res.status_code == 404 and res.json()["error"] == "not_found"
    assert http.delete("/api/rooms/empty", headers=OK).status_code == 404


def test_remove_ban_mute_message_close_make_the_rest_calls(real):
    assert http.delete("/api/rooms/standup/participants/aiko", headers=OK).status_code == 204
    assert http.delete("/api/rooms/standup/participants/aiko?ban=true", headers=OK).status_code == 204
    assert http.post("/api/rooms/standup/participants/aiko/mute", json={"muted": True, "sources": ["microphone"]}, headers=OK).status_code == 204
    assert http.post("/api/rooms/standup/messages", json={"payload": "Five minutes left"}, headers=OK).status_code == 204
    assert http.delete("/api/rooms/standup", headers=OK).status_code == 204
    assert [(c[0], c[1], c[3] and json.loads(c[3])) for c in FakeAPI.calls] == [
        ("DELETE", "/v1/rooms/standup/participants/aiko", ""),
        ("DELETE", "/v1/rooms/standup/participants/aiko?ban=true", ""),
        ("POST", "/v1/rooms/standup/participants/aiko/mute", {"muted": True, "sources": ["microphone"]}),
        ("POST", "/v1/rooms/standup/messages", {"payload": "Five minutes left", "topic": "announcements"}),
        ("DELETE", "/v1/rooms/standup", ""),
    ]


def test_bad_input_is_refused_before_any_call(real):
    assert http.post("/api/rooms/standup/participants/aiko/mute", json={"muted": True, "sources": ["nose"]}, headers=OK).status_code == 400
    assert http.post("/api/rooms/standup/messages", json={"payload": ""}, headers=OK).status_code == 400
    assert http.delete("/api/rooms/standup/participants/not%20valid!", headers=OK).status_code == 400
    assert FakeAPI.calls == []


def test_tokens_watch_only_by_default(real):
    body = http.post("/api/tokens", json={"room": "standup", "identity": "operator"}, headers=OK).json()
    claims = decode_token(body["token"]).claims
    assert (claims["room"], claims["sub"], claims["exp"] - claims["iat"]) == ("standup", "operator", 600)
    assert claims["grants"]["publish"] is False
    body = http.post("/api/tokens", json={"room": "standup", "identity": "tester", "publish": True}, headers=OK).json()
    assert decode_token(body["token"]).claims["grants"]["sources"] == ["camera", "microphone"]
    assert FakeAPI.calls == []  # signed locally


def test_cli(real, capsys):
    assert cli.main(["rooms"], real) == 0
    assert cli.main(["participants", "standup"], real) == 0
    assert cli.main(["mute", "standup", "aiko"], real) == 0
    assert cli.main(["remove", "standup", "aiko", "--ban"], real) == 0
    assert cli.main(["close", "empty"], real) == 1
    out, err = capsys.readouterr()
    assert "standup\t2 in the room" in out and "aiko\tAiko\tmicrophone" in out and "banned" in out
    assert "not_found" in err
    assert ("POST", "/v1/rooms/standup/participants/aiko/mute") in [(c[0], c[1]) for c in FakeAPI.calls]
