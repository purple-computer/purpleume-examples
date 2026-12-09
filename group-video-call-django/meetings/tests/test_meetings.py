import json

import pytest
from django.core.cache import cache
from django.test import Client as HttpClient
from purpleume import decode_token

from meetings import purpleume
from meetings.models import Meeting
from meetings.views import ATTENDEE_GRANTS, TOKEN_TTL

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
PASSCODE = "correct horse battery"


@pytest.fixture(autouse=True)
def config(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.HOST_PASSCODE = PASSCODE
    purpleume.reset()
    cache.clear()
    yield
    purpleume.reset()


@pytest.fixture
def meeting(db):
    return Meeting.objects.create()


def post_json(client, path, data=None):
    return client.post(path, json.dumps(data or {}), content_type="application/json")


def joined(meeting, name="Ada"):
    client = HttpClient()
    assert post_json(client, f"/m/{meeting.code}/join", {"name": name}).status_code == 204
    return client


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


@pytest.mark.django_db
def test_the_passcode_makes_a_meeting(client):
    res = client.post("/", {"passcode": PASSCODE})
    assert res.status_code == 302
    meeting = Meeting.objects.get()
    assert res["Location"] == f"/m/{meeting.code}/"
    assert meeting.room == f"meet-{meeting.code}"
    assert client.get(res["Location"]).status_code == 200


@pytest.mark.django_db
def test_a_wrong_passcode_makes_nothing(client):
    assert client.post("/", {"passcode": "not the passcode"}).status_code == 403
    assert not Meeting.objects.exists()


@pytest.mark.django_db
def test_a_short_passcode_setting_is_reported(client, settings):
    settings.HOST_PASSCODE = "short"
    res = client.post("/", {"passcode": "short"})
    assert res.status_code == 500
    assert "Set HOST_PASSCODE to at least 12 characters" in res.content.decode()


@pytest.mark.django_db
def test_guessing_the_passcode_is_limited(client):
    for _ in range(10):
        assert client.post("/", {"passcode": "guess"}).status_code == 403
    assert client.post("/", {"passcode": PASSCODE}).status_code == 429


@pytest.mark.django_db
def test_a_made_up_link_is_a_404(client):
    assert client.get("/m/abcdefghij/").status_code == 404
    assert post_json(client, "/m/abcdefghij/join", {"name": "Eve"}).status_code == 404
    assert post_json(client, "/m/abcdefghij/token").status_code == 404


def test_a_name_is_needed(meeting, client):
    assert post_json(client, f"/m/{meeting.code}/join", {"name": "  "}).status_code == 400


def test_no_token_without_a_name(meeting, client):
    assert post_json(client, f"/m/{meeting.code}/token").status_code == 401


def test_the_token(meeting):
    client = joined(meeting, "Ada\u0000 Lovelace")
    res = post_json(client, f"/m/{meeting.code}/token")
    assert res.status_code == 200
    assert "no-cache" in res["Cache-Control"] or "max-age=0" in res["Cache-Control"]
    claims = decode_token(res.json()["token"]).claims
    assert claims["room"] == meeting.room
    assert claims["sub"] == client.session["attendee"]["identity"]
    assert claims["sub"].startswith("u-")
    assert claims["name"] == "Ada Lovelace"
    assert claims["exp"] - claims["iat"] == TOKEN_TTL
    assert claims["grants"] == ATTENDEE_GRANTS.to_dict()
    assert claims["grants"]["sources"] == ["camera", "microphone", "screen"]
    assert claims["grants"]["message"] is False


def test_the_same_person_after_a_reload(meeting):
    client = joined(meeting)
    first = decode_token(post_json(client, f"/m/{meeting.code}/token").json()["token"]).claims["sub"]
    second = decode_token(post_json(client, f"/m/{meeting.code}/token").json()["token"]).claims["sub"]
    assert first == second


def test_the_session_of_another_meeting_does_not_open_this_one(meeting):
    other = Meeting.objects.create()
    client = joined(other)
    res = post_json(client, f"/m/{meeting.code}/token")
    assert res.status_code == 403
    assert res.json()["error"] == "enter your name for this meeting"


def test_csrf_is_enforced(meeting):
    client = HttpClient(enforce_csrf_checks=True)
    assert post_json(client, f"/m/{meeting.code}/join", {"name": "Ada"}).status_code == 403
    page = client.get(f"/m/{meeting.code}/")
    token = page.cookies["csrftoken"].value
    res = client.post(f"/m/{meeting.code}/join", json.dumps({"name": "Ada"}), content_type="application/json", HTTP_X_CSRFTOKEN=token)
    assert res.status_code == 204


def test_without_the_secret_the_token_view_says_so(meeting, settings):
    client = joined(meeting)
    settings.PURPLEUME_API_SECRET = ""
    purpleume.reset()
    res = post_json(client, f"/m/{meeting.code}/token")
    assert res.status_code == 500
    assert "PURPLEUME_API_SECRET" in res.json()["error"]


def test_get_is_not_allowed(meeting):
    client = joined(meeting)
    assert client.get(f"/m/{meeting.code}/token").status_code == 405


def test_the_page_never_contains_the_secret(meeting, client):
    assert SECRET not in client.get(f"/m/{meeting.code}/").content.decode()
