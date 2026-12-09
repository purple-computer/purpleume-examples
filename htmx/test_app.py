import re
from types import SimpleNamespace as NS

import pytest
from purpleume import APIConnectionError, decode_token

from app import GRANTS, TOKEN_TTL, Cached, create_app

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
PASSCODE = "correct horse battery"
ENV = {"PURPLEUME_API_SECRET": SECRET, "ROOM_PASSCODE": PASSCODE, "ROOMS": "lobby,standup"}


class FakeRest:
    """Stands in for purpleume.Client: the room list and the roster."""

    def __init__(self):
        self.calls = 0
        self.fail = False
        self.people = {}
        self.rooms = NS(list_all=self.list_rooms)
        self.participants = NS(list_all=self.list_people)

    def list_rooms(self, limit=None):
        self.calls += 1
        if self.fail:
            raise APIConnectionError("offline")
        return [NS(name="lobby", participant_count=2), NS(name="elsewhere", participant_count=9)]

    def list_people(self, room):
        self.calls += 1
        if self.fail:
            raise APIConnectionError("offline")
        return self.people.get(room, [])


@pytest.fixture
def rest():
    return FakeRest()


@pytest.fixture
def client(rest):
    return create_app(ENV, rest=rest).test_client()


def join(client, name="Ada", room="lobby", passcode=PASSCODE):
    return client.post("/join", data={"name": name, "room": room, "passcode": passcode})


def token_in(html: str) -> str:
    return re.search(r'data-token="([^"]+)"', html).group(1)


def test_healthz_and_page(client):
    assert client.get("/healthz").status_code == 200
    page = client.get("/").get_data(as_text=True)
    assert 'hx-post="/join"' in page
    assert 'hx-get="/rooms" hx-trigger="load, every 5s"' in page
    assert 'integrity="sha384-' in page
    assert "pum_sk_" not in page


def test_room_list_shows_the_rooms_of_this_app_with_counts(client):
    html = client.get("/rooms").get_data(as_text=True)
    assert re.search(r'data-room="lobby">lobby\s*<span class="count">2 people', html)
    assert re.search(r'data-room="standup">standup\s*<span class="count">0 people', html)
    assert "elsewhere" not in html  # other rooms of the project are not shown


def test_room_list_is_cached_and_survives_an_api_error(rest):
    client = create_app(ENV, rest=rest).test_client()
    client.get("/rooms")
    client.get("/rooms")
    assert rest.calls == 1
    rest.fail = True
    other = create_app(ENV, rest=rest).test_client()
    html = other.get("/rooms").get_data(as_text=True)
    assert "?" in html and "could not be read" in html


def test_join_answers_the_call_fragment_with_a_token(client):
    res = join(client)
    assert res.status_code == 200
    assert res.headers["Cache-Control"] == "no-store"
    html = res.get_data(as_text=True)
    assert 'id="call"' in html and 'data-room="lobby"' in html
    claims = decode_token(token_in(html)).claims
    assert claims["room"] == "lobby"
    assert claims["name"] == "Ada"
    assert re.fullmatch(r"user-[0-9a-f]{12}", claims["sub"])
    assert claims["exp"] - claims["iat"] == TOKEN_TTL
    assert claims["grants"] == GRANTS.to_dict()
    assert claims["grants"]["sources"] == ["camera", "microphone"]


def test_join_refuses_with_the_form_and_422(client):
    for res in (join(client, passcode="nope"), join(client, room="other"), join(client, name=""), join(client, name="a\nb")):
        assert res.status_code == 422
        html = res.get_data(as_text=True)
        assert 'id="join-form"' in html and "data-token" not in html
    assert "Wrong passcode" in join(client, passcode="nope").get_data(as_text=True)


def test_names_are_escaped_in_fragments(client, rest):
    html = join(client, name="<img src=x onerror=alert(1)>").get_data(as_text=True)
    assert "<img src=x" not in html
    assert "&lt;img src=x" in html


def test_token_comes_from_the_session_only(client):
    first = decode_token(token_in(join(client, room="standup").get_data(as_text=True))).claims
    res = client.post("/token", json={"room": "lobby", "identity": "admin"})
    assert res.status_code == 200
    again = decode_token(res.get_json()["token"]).claims
    assert again["sub"] == first["sub"]  # the same participant when the SDK reconnects
    assert again["room"] == "standup"  # the body is ignored


def test_token_needs_a_join(client):
    assert client.post("/token").status_code == 401


def test_a_forged_session_cookie_is_ignored(client):
    client.set_cookie("session", "eyJ1c2VyIjp7ImlkIjoiYWRtaW4iLCJyb29tIjoibG9iYnkifX0.forged.sig")
    assert client.post("/token").status_code == 401


def test_roster_of_the_callers_room(client, rest):
    assert client.get("/roster").status_code == 204  # no call: nothing to swap
    join(client)
    me = client.post("/token").get_json()["token"]
    identity = decode_token(me).claims["sub"]
    rest.people["lobby"] = [
        NS(identity=identity, name="Ada", tracks=[]),
        NS(identity="user-2", name="Ben <3", tracks=[NS(source="microphone", muted=True), NS(source="camera", muted=False)]),
    ]
    html = client.get("/roster").get_data(as_text=True)
    assert "Ada (you)" in html
    assert "Ben &lt;3" in html
    assert '<span class="muted">microphone off</span>' in html
    assert "camera off" not in html


def test_leave_forgets_the_room(client):
    join(client)
    res = client.post("/leave")
    assert res.status_code == 200 and 'id="join-form"' in res.get_data(as_text=True)
    assert client.post("/token").status_code == 401


def test_without_settings_healthz_works_and_join_says_what_is_missing():
    bare = create_app({"ROOMS": "lobby"}).test_client()
    assert bare.get("/healthz").status_code == 200
    res = bare.post("/join", data={"name": "Ada", "room": "lobby", "passcode": "x"})
    assert res.status_code == 500
    assert "ROOM_PASSCODE" in res.get_data(as_text=True)
    short = create_app({**ENV, "ROOM_PASSCODE": "short"}, rest=FakeRest()).test_client()
    assert short.post("/join", data={"name": "Ada", "room": "lobby", "passcode": "short"}).status_code == 500


def test_cached_reloads_after_its_time():
    now = [0.0]
    cache = Cached(3, clock=lambda: now[0])
    loads = []
    load = lambda: loads.append(1) or len(loads)  # noqa: E731
    assert cache.get("k", load) == 1
    now[0] = 2.9
    assert cache.get("k", load) == 1
    now[0] = 3.1
    assert cache.get("k", load) == 2
