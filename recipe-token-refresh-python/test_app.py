import os
import time

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["ROOM_PASSCODE"] = "room-passcode-123"

import pytest
from fastapi.testclient import TestClient
from purpleume import decode_token

import app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("TOKEN_TTL_SECONDS", raising=False)
    return TestClient(app.app)


def sign_in(client, name="Ann", room="demo", passcode="room-passcode-123"):
    return client.post("/api/sign-in", json={"name": name, "room": room, "passcode": passcode})


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_token_needs_a_session(client):
    assert client.post("/api/token", json={"room": "demo"}).status_code == 401
    client.cookies.set("session", "forged.value")
    assert client.post("/api/token", json={"room": "demo"}).status_code == 401


def test_sign_in_needs_the_passcode(client):
    res = sign_in(client, passcode="wrong")
    assert res.status_code == 401
    assert "session" not in res.cookies


def test_sign_in_sets_an_http_only_strict_cookie(client):
    res = sign_in(client)
    assert res.json() == {"identity": "ann", "name": "Ann", "room": "demo"}
    cookie = res.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie


def test_token_is_short_lived_and_for_the_members_room(client):
    sign_in(client)
    res = client.post("/api/token", json={"room": "demo"})
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    assert res.json()["ttl"] == 300
    claims = decode_token(res.json()["token"]).claims
    assert (claims["room"], claims["sub"], claims["name"]) == ("demo", "ann", "Ann")
    assert claims["exp"] - claims["iat"] == 300


def test_a_refresh_keeps_room_and_identity(client):
    sign_in(client)
    first = decode_token(client.post("/api/token", json={"room": "demo"}).json()["token"]).claims
    second = decode_token(client.post("/api/token", json={"room": "demo"}).json()["token"]).claims
    assert (first["room"], first["sub"]) == (second["room"], second["sub"])
    assert first["jti"] != second["jti"]


def test_token_refuses_another_room(client):
    sign_in(client)
    assert client.post("/api/token", json={"room": "someone-else"}).status_code == 403


def test_sign_out_stops_the_refreshes(client):
    sign_in(client)
    client.post("/api/sign-out")
    assert client.post("/api/token", json={"room": "demo"}).status_code == 401


def test_an_expired_session_is_refused(client, monkeypatch):
    sign_in(client)
    later = time.time() + app.SESSION_SECONDS + 1
    monkeypatch.setattr(app.time, "time", lambda: later)
    assert client.post("/api/token", json={"room": "demo"}).status_code == 401


def test_a_changed_passcode_signs_everyone_out(client, monkeypatch):
    sign_in(client)
    monkeypatch.setenv("ROOM_PASSCODE", "a-new-passcode-456")
    assert client.post("/api/token", json={"room": "demo"}).status_code == 401


def test_ttl_comes_from_the_environment(client, monkeypatch):
    sign_in(client)
    monkeypatch.setenv("TOKEN_TTL_SECONDS", "60")
    assert client.post("/api/token", json={"room": "demo"}).json()["ttl"] == 60
    monkeypatch.setenv("TOKEN_TTL_SECONDS", "30")  # below the minimum of 60
    assert client.post("/api/token", json={"room": "demo"}).status_code == 500


def test_sign_in_refuses_bad_names_and_rooms(client):
    assert sign_in(client, name="???").status_code == 400
    assert sign_in(client, room="no spaces").status_code == 400


def test_me_says_who_is_signed_in(client):
    assert client.get("/api/me").json() == {"user": None}
    sign_in(client)
    assert client.get("/api/me").json() == {"user": {"identity": "ann", "name": "Ann", "room": "demo"}}
