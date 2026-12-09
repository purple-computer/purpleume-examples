import json
import re
from datetime import timedelta

import pytest
from django.contrib.auth.models import User
from django.test import Client as HttpClient
from django.utils import timezone
from purpleume import decode_token

from lessons import links, views
from lessons.models import Lesson

pytestmark = pytest.mark.django_db


@pytest.fixture
def tutor():
    return User.objects.create_user("ada", password="pw-not-used-1", first_name="Ada", last_name="L")


@pytest.fixture
def lesson(tutor):
    return Lesson.objects.create(tutor=tutor)


def signed_in(user, csrf=False):
    client = HttpClient(enforce_csrf_checks=csrf)
    client.force_login(user)
    return client


def ask(client, room, **body):
    return client.post(f"/api/lessons/{room}/token/", data=json.dumps(body), content_type="application/json")


def claims(response):
    assert response.status_code == 200, response.content
    return decode_token(response.json()["token"]).claims


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_opening_a_lesson_needs_a_sign_in(client):
    assert client.post("/").status_code == 302
    assert not Lesson.objects.exists()


def test_the_tutor_opens_a_lesson_and_gets_a_student_link(tutor):
    client = signed_in(tutor)
    res = client.post("/")
    lesson = Lesson.objects.get()
    assert res["Location"] == f"/lessons/{lesson.room}/"
    assert re.fullmatch(r"lesson-[0-9a-f]{12}", lesson.room)
    assert lesson.expires_at - lesson.created_at == timedelta(hours=3)
    page = client.get(res["Location"]).content.decode()
    link = re.search(r'/join/([^/"]+)/', page).group(1)
    assert links.room_of(link) == lesson.room


def test_tutor_token(lesson):
    c = claims(ask(signed_in(lesson.tutor), lesson.room))
    assert c["room"] == lesson.room
    assert c["sub"].startswith("tutor-")
    assert c["name"] == "Ada L"
    assert json.loads(c["metadata"]) == {"role": "tutor"}
    assert c["grants"] == views.GRANTS.to_dict() and c["grants"]["message"] is True
    assert c["exp"] - c["iat"] == views.TOKEN_TTL


def test_another_user_is_not_the_tutor(lesson):
    other = User.objects.create_user("eve", password="pw-not-used-1")
    assert ask(signed_in(other), lesson.room).status_code == 403
    assert signed_in(other).get(f"/lessons/{lesson.room}/").status_code == 404


def test_student_token_with_the_link(client, lesson):
    link = links.student_link(lesson.room)
    assert client.get(f"/join/{link}/").status_code == 200
    c = claims(ask(client, lesson.room, link=link, name="Kenji"))
    assert c["room"] == lesson.room and c["sub"].startswith("student-") and c["name"] == "Kenji"
    assert json.loads(c["metadata"]) == {"role": "student"}


def test_a_reconnect_brings_back_the_same_participant(client, lesson):
    link = links.student_link(lesson.room)
    first = claims(ask(client, lesson.room, link=link, name="Kenji"))["sub"]
    assert claims(ask(client, lesson.room, link=link, name="Kenji"))["sub"] == first
    # Another browser is another student.
    assert claims(ask(HttpClient(), lesson.room, link=link, name="Mia"))["sub"] != first


def test_a_link_works_only_for_its_room(client, tutor, lesson):
    other = Lesson.objects.create(tutor=tutor)
    link = links.student_link(other.room)
    assert ask(client, lesson.room, link=link, name="Kenji").status_code == 403
    assert ask(client, lesson.room, name="Kenji").status_code == 403


def test_a_changed_link_is_refused(client, lesson):
    link = links.student_link(lesson.room)
    assert ask(client, lesson.room, link=link[:-2] + "xx", name="Kenji").status_code == 403
    assert client.get(f"/join/{link[:-2]}xx/").status_code == 403


def test_links_expire(client, lesson, monkeypatch):
    link = links.student_link(lesson.room)
    later = timezone.now().timestamp() + 3 * 3600 + 5
    monkeypatch.setattr("django.core.signing.time.time", lambda: later)
    assert links.room_of(link) is None


def test_an_ended_lesson_gives_no_tokens(client, lesson):
    lesson.expires_at = timezone.now() - timedelta(seconds=1)
    lesson.save()
    assert ask(client, lesson.room, link=links.student_link(lesson.room), name="Kenji").status_code == 404
    assert ask(signed_in(lesson.tutor), lesson.room).status_code == 404


@pytest.mark.parametrize("name", ["", " ", "x" * 41, "a\nb", None])
def test_student_names_are_checked(client, lesson, name):
    assert ask(client, lesson.room, link=links.student_link(lesson.room), name=name).status_code == 400


def test_csrf_is_enforced(lesson):
    client = signed_in(lesson.tutor, csrf=True)
    assert ask(client, lesson.room).status_code == 403
    csrf = client.get(f"/lessons/{lesson.room}/").cookies["csrftoken"].value
    res = client.post(f"/api/lessons/{lesson.room}/token/", data="{}", content_type="application/json", HTTP_X_CSRFTOKEN=csrf)
    assert res.status_code == 200


def test_get_is_refused(lesson):
    assert signed_in(lesson.tutor).get(f"/api/lessons/{lesson.room}/token/").status_code == 405


def test_the_request_limit(client, lesson):
    link = links.student_link(lesson.room)
    codes = [ask(client, lesson.room, link=link, name="K").status_code for _ in range(views.LIMIT + 2)]
    assert codes[0] == 200 and codes[-1] == 429


def test_without_the_secret_the_view_says_so(lesson, settings):
    settings.PURPLEUME_API_SECRET = ""
    assert ask(signed_in(lesson.tutor), lesson.room).status_code == 500


def test_the_page_never_holds_the_secret(lesson):
    page = signed_in(lesson.tutor).get(f"/lessons/{lesson.room}/").content.decode()
    assert "pum_sk_" not in page
