import json
from datetime import timedelta

import pytest
from django.core.cache import cache
from django.test import Client as HttpClient
from django.utils import timezone
from purpleume import NotFoundError, decode_token

from classes import purpleume
from classes.models import Classroom, Student

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
PASSCODE = "teach2026"

pytestmark = pytest.mark.django_db


class FakeRest:
    """Stands in for purpleume.Client: records the calls, or raises `fail`."""

    def __init__(self, fail=None):
        self.calls, self.fail = [], fail
        self.participants = self.rooms = self

    def _call(self, *args, **kwargs):
        if self.fail:
            raise self.fail
        self.calls.append((args, kwargs))

    def mute(self, room, identity, **kwargs):
        self._call("mute", room, identity, **kwargs)

    def send_message(self, room, payload, **kwargs):
        self._call("send_message", room, payload, **kwargs)

    def close(self, room):
        self._call("close", room)


@pytest.fixture(autouse=True)
def config(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.TEACHER_PASSCODE = PASSCODE
    purpleume.reset()
    cache.clear()
    yield
    purpleume.reset()


@pytest.fixture
def rest(monkeypatch):
    fake = FakeRest()
    monkeypatch.setattr(purpleume, "rest", lambda: fake)
    return fake


def send(client, path, data=None):
    return client.post(path, json.dumps(data if data is not None else {}), content_type="application/json")


def claims(res):
    assert res.status_code == 200, res.content
    return decode_token(res.json()["token"]).claims


def teacher():
    client = HttpClient()
    res = send(client, "/api/teacher", {"passcode": PASSCODE})
    assert res.status_code == 200, res.content
    return client, res.json()["code"]


def student(code, name="Ana"):
    client = HttpClient()
    res = send(client, "/api/join", {"code": code.lower(), "name": name})
    assert res.status_code == 200, res.content
    return client, client.session["class"]["identity"]


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_page(client):
    assert client.get("/").status_code == 200
    assert "csrftoken" in client.cookies


def test_teacher_starts_a_class():
    client, code = teacher()
    classroom = Classroom.objects.get(code=code)
    assert classroom.room.startswith("class-")
    assert client.get("/api/me").json() == {"role": "teacher", "code": code}
    c = claims(send(client, "/api/token"))
    assert c["sub"] == "teacher"
    assert c["room"] == classroom.room
    assert c["grants"] == purpleume.TEACHER_GRANTS.to_dict()
    assert c["moderation"] is True
    assert json.loads(c["metadata"]) == {"role": "teacher"}
    assert c["exp"] - c["iat"] == 600


def test_wrong_passcode_and_limit():
    client = HttpClient()
    assert send(client, "/api/teacher", {"passcode": "nope"}).status_code == 401
    for _ in range(9):
        send(client, "/api/teacher", {"passcode": "nope"})
    assert send(client, "/api/teacher", {"passcode": PASSCODE}).status_code == 429


def test_short_passcode(settings):
    settings.TEACHER_PASSCODE = "short"
    res = send(HttpClient(), "/api/teacher", {"passcode": "short"})
    assert res.status_code == 500
    assert "TEACHER_PASSCODE" in res.json()["error"]


def test_missing_secret(settings):
    settings.PURPLEUME_API_SECRET = ""
    purpleume.reset()
    client, _ = teacher()
    res = send(client, "/api/token")
    assert res.status_code == 500
    assert "PURPLEUME_API_SECRET" in res.json()["error"]


def test_student_joins_as_a_listener():
    _, code = teacher()
    client, identity = student(code, "  Ana ​ Lee ")
    assert identity.startswith("s-")
    assert client.get("/api/me").json() == {"role": "student", "code": code, "name": "Ana Lee", "allowed": False}
    c = claims(send(client, "/api/token"))
    assert c["sub"] == identity
    assert c["name"] == "Ana Lee"
    assert c["room"] == Classroom.objects.get(code=code).room
    assert c["grants"] == purpleume.LISTENER_GRANTS.to_dict()
    assert c["grants"]["publish"] is False and c["grants"]["message"] is True
    assert c["moderation"] is True
    assert json.loads(c["metadata"]) == {"role": "student"}


def test_join_checks():
    _, code = teacher()
    client = HttpClient()
    assert send(client, "/api/join", {"code": code, "name": "  "}).json() == {"error": "enter your name"}
    assert send(client, "/api/join", {"code": "ZZZZZZ", "name": "Ana"}).status_code == 404
    assert send(client, "/api/join", {"code": "I0O1", "name": "Ana"}).status_code == 404
    assert send(client, "/api/token").status_code == 404
    assert client.get("/api/me").json() == {"role": None}


def test_joining_again_is_a_new_student():
    _, code = teacher()
    client, first = student(code)
    send(client, "/api/join", {"code": code, "name": "Ana"})
    assert client.session["class"]["identity"] != first


def test_speak_allow_and_stop(rest):
    t, code = teacher()
    s, identity = student(code)
    room = Classroom.objects.get(code=code).room
    res = send(t, "/api/speak", {"identity": identity, "allowed": True})
    assert res.json() == {"allowed": True, "delivered": True}
    assert rest.calls == [
        (("mute", room, identity), {"muted": False, "sources": ["camera", "microphone"]}),
        (("send_message", room, '{"allowed": true}'), {"topic": "speak", "to": [identity]}),
    ]
    assert s.get("/api/me").json()["allowed"] is True
    assert claims(send(s, "/api/token"))["grants"] == purpleume.SPEAKER_GRANTS.to_dict()

    rest.calls.clear()
    send(t, "/api/speak", {"identity": identity, "allowed": False})
    assert rest.calls[0] == (("mute", room, identity), {"muted": True, "sources": ["camera", "microphone"]})
    assert claims(send(s, "/api/token"))["grants"]["publish"] is False


def test_speak_to_someone_not_in_the_room(monkeypatch):
    monkeypatch.setattr(purpleume, "rest", lambda: FakeRest(fail=NotFoundError("not here", code="not_found")))
    t, code = teacher()
    _, identity = student(code)
    assert send(t, "/api/speak", {"identity": identity, "allowed": True}).json() == {"allowed": True, "delivered": False}


def test_speak_is_for_the_teacher_of_that_class(rest):
    t, code = teacher()
    s, identity = student(code)
    assert send(s, "/api/speak", {"identity": identity, "allowed": True}).status_code == 403
    assert send(HttpClient(), "/api/speak", {"identity": identity, "allowed": True}).status_code == 403
    other, _ = teacher()
    assert send(other, "/api/speak", {"identity": identity, "allowed": True}).status_code == 404
    assert send(t, "/api/speak", {"identity": "s-made-up", "allowed": True}).status_code == 404
    assert rest.calls == []


def test_end_class(rest):
    t, code = teacher()
    s, _ = student(code)
    room = Classroom.objects.get(code=code).room
    assert send(s, "/api/end").status_code == 403
    assert send(t, "/api/end").status_code == 204
    assert rest.calls == [(("close", room), {})]
    assert not Classroom.objects.filter(code=code).exists()
    assert not Student.objects.exists()
    assert send(s, "/api/token").json() == {"error": "the class has ended"}
    assert s.get("/api/me").json() == {"role": None, "ended": True}
    assert send(HttpClient(), "/api/join", {"code": code, "name": "Bo"}).status_code == 404
    assert t.get("/api/me").json() == {"role": None}


def test_end_an_empty_room(monkeypatch):
    monkeypatch.setattr(purpleume, "rest", lambda: FakeRest(fail=NotFoundError("no room", code="not_found")))
    t, _ = teacher()
    assert send(t, "/api/end").status_code == 204


def test_a_class_lasts_six_hours():
    t, code = teacher()
    s, _ = student(code)
    Classroom.objects.filter(code=code).update(started_at=timezone.now() - timedelta(hours=6, seconds=1))
    assert send(s, "/api/token").status_code == 410
    assert send(HttpClient(), "/api/join", {"code": code, "name": "Bo"}).status_code == 404
    # Starting a new class clears the ended ones.
    teacher()
    assert not Classroom.objects.filter(code=code).exists()


def test_leave():
    _, code = teacher()
    s, _ = student(code)
    assert send(s, "/api/leave").status_code == 204
    assert s.get("/api/me").json() == {"role": None}


def test_csrf_is_checked():
    client = HttpClient(enforce_csrf_checks=True)
    assert send(client, "/api/teacher", {"passcode": PASSCODE}).status_code == 403


def test_get_is_refused(client):
    assert client.get("/api/token").status_code == 405
