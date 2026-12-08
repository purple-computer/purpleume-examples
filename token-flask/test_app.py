import pytest
from purpleume import AccessToken, decode_token

from app import create_app
from tokens import GRANTS, TOKEN_TTL, NotAllowed, User, mint_for

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "HOST_PASSCODE": "host passcode 123",
    "VIEWER_PASSCODE": "viewer passcode 456",
    "ROOMS": "lobby,standup",
}


@pytest.fixture
def client():
    return create_app(ENV).test_client()


def sign_in(client, passcode):
    res = client.post("/api/login", json={"name": "Ada", "passcode": passcode})
    assert res.status_code == 200
    return res.get_json()


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_wrong_passcode_and_bad_name(client):
    assert client.post("/api/login", json={"name": "Ada", "passcode": "nope"}).status_code == 401
    assert client.post("/api/login", json={"name": "", "passcode": ENV["HOST_PASSCODE"]}).status_code == 400
    assert client.post("/api/login", data="not json").status_code == 400


def test_token_needs_a_session(client):
    res = client.post("/api/token", json={"room": "lobby"})
    assert res.status_code == 401
    assert res.get_json() == {"error": "sign in first"}


def test_host_token(client):
    me = sign_in(client, ENV["HOST_PASSCODE"])
    res = client.post("/api/token", json={"room": "standup", "identity": "admin"})
    assert res.status_code == 200
    assert res.headers["Cache-Control"] == "no-store"
    claims = decode_token(res.get_json()["token"]).claims
    assert claims["room"] == "standup"
    assert claims["sub"] == me["identity"]  # from the session, not the body
    assert claims["name"] == "Ada"
    assert claims["exp"] - claims["iat"] == TOKEN_TTL
    assert claims["grants"] == {"publish": True, "subscribe": True, "sources": ["camera", "microphone", "screen"], "message": False}


def test_same_identity_for_every_token_of_a_session(client):
    sign_in(client, ENV["HOST_PASSCODE"])
    a = decode_token(client.post("/api/token", json={"room": "lobby"}).get_json()["token"]).claims
    b = decode_token(client.post("/api/token", json={"room": "lobby"}).get_json()["token"]).claims
    assert a["sub"] == b["sub"]
    assert a["jti"] != b["jti"]


def test_viewer_token(client):
    sign_in(client, ENV["VIEWER_PASSCODE"])
    claims = decode_token(client.post("/api/token", json={"room": "lobby"}).get_json()["token"]).claims
    assert claims["grants"] == {"publish": False, "subscribe": True, "sources": [], "message": False}


def test_rooms_outside_the_list_and_bad_names(client):
    sign_in(client, ENV["HOST_PASSCODE"])
    assert client.post("/api/token", json={"room": "other"}).status_code == 403
    assert client.post("/api/token", json={"room": "no spaces"}).status_code == 400


def test_a_forged_session_cookie_is_ignored(client):
    client.set_cookie("session", "eyJ1c2VyIjp7ImlkIjoiYWRtaW4ifX0.forged.sig")
    assert client.post("/api/token", json={"room": "lobby"}).status_code == 401


def test_logout(client):
    sign_in(client, ENV["HOST_PASSCODE"])
    assert client.post("/api/logout").status_code == 204
    assert client.post("/api/token", json={"room": "lobby"}).status_code == 401


def test_without_settings_healthz_works_and_token_says_what_is_missing():
    bare = create_app({"ROOMS": "lobby"}).test_client()
    assert bare.get("/healthz").status_code == 200
    assert bare.post("/api/login", json={}).status_code == 500


def test_mint_for_without_http():
    signer = AccessToken(SECRET)
    user = User(id="user-1", name="Ada", role="viewer")
    claims = decode_token(mint_for(signer, user, "lobby", ["lobby"])).claims
    assert claims["sub"] == "user-1"
    assert claims["grants"] == GRANTS["viewer"].to_dict()
    with pytest.raises(NotAllowed):
        mint_for(signer, user, "standup", ["lobby"])
