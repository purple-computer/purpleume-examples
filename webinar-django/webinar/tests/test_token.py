import pytest
from django.contrib.auth.models import User
from django.test import Client as HttpClient
from purpleume import decode_token

from webinar import calls

from .conftest import ROOM, attendee, presenter

pytestmark = pytest.mark.django_db


def claims(response):
    assert response.status_code == 200, response.content
    return decode_token(response.json()["token"]).claims


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_without_joining_there_is_no_token(client):
    assert client.post("/api/token/").status_code == 401
    assert b"Your name" in client.get("/").content


def test_an_empty_name_is_refused(client):
    assert client.post("/join/", {"name": "  "}).status_code == 400


def test_attendees_watch_and_may_send_messages():
    c = claims(attendee("Aiko").post("/api/token/"))
    assert c["room"] == ROOM
    assert c["sub"].startswith("attendee-")
    assert c["name"] == "Aiko"
    assert c["grants"] == {"publish": False, "subscribe": True, "sources": [], "message": True}
    assert c["exp"] - c["iat"] == calls.TOKEN_TTL


def test_staff_present_with_screen():
    client, user = presenter()
    c = claims(client.post("/api/token/"))
    assert c["sub"] == f"presenter-{user.pk}"
    assert c["name"] == "Pat"
    assert c["grants"] == calls.PRESENTER_GRANTS.to_dict()
    assert "screen" in c["grants"]["sources"]


def test_presenters_group_presents_too():
    client, _ = presenter("gina", staff=False)
    assert claims(client.post("/api/token/"))["sub"].startswith("presenter-")


def test_a_signed_in_user_outside_the_group_is_not_a_presenter():
    user = User.objects.create_user("olga", password="pw-not-used-1")
    client = HttpClient()
    client.force_login(user)
    assert client.post("/api/token/").status_code == 401


def test_the_body_cannot_change_the_role():
    c = claims(attendee().post("/api/token/", {"role": "presenter", "identity": "presenter-1"}))
    assert c["grants"]["publish"] is False


def test_csrf_is_enforced():
    client = HttpClient(enforce_csrf_checks=True)
    csrf = client.get("/").cookies["csrftoken"].value
    client.post("/join/", {"name": "Aiko", "csrfmiddlewaretoken": csrf})
    assert client.post("/api/token/").status_code == 403
    assert client.post("/api/token/", HTTP_X_CSRFTOKEN=csrf).status_code == 200


def test_without_the_secret_the_view_says_so(settings):
    settings.PURPLEUME_API_SECRET = ""
    client = HttpClient(raise_request_exception=False)
    client.post("/join/", {"name": "Aiko"})
    assert client.post("/api/token/").status_code == 500
