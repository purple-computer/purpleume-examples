import json
import time

import pytest
from django.core.cache import cache
from django.test import Client as HttpClient
from purpleume import NotFoundError, decode_token, sign_webhook

from interviews import purpleume, views
from interviews.models import Interview, Scorecard

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
PASSCODE = "panel passcode 2026"
WEBHOOK_SECRET = "whsec_dGVzdC13ZWJob29rLXNlY3JldC0wMTIzNDU2Nzg5"
RECORDER_SECRET = "recorder-secret-0123456789"


@pytest.fixture(autouse=True)
def config(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.INTERVIEWER_PASSCODE = PASSCODE
    settings.PURPLEUME_WEBHOOK_SECRET = WEBHOOK_SECRET
    settings.RECORDER_URL = "http://recorder.test"
    settings.RECORDER_SECRET = RECORDER_SECRET
    purpleume.reset()
    cache.clear()
    yield
    purpleume.reset()


@pytest.fixture
def interview(db):
    return Interview.objects.create(candidate_name="Grace Hopper", position="Engineer")


def send(client, path, data=None, method="post", **extra):
    return getattr(client, method)(path, json.dumps(data if data is not None else {}), content_type="application/json", **extra)


def interviewer(name="Ada"):
    client = HttpClient()
    res = client.post("/sign-in", {"name": name, "passcode": PASSCODE})
    assert res.status_code == 302, res.content
    return client


def claims(res):
    assert res.status_code == 200, res.content
    return decode_token(res.json()["token"]).claims


def key_of(interview):
    return views.candidate_key(interview)


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


# ---- Sign-in and scheduling ----


@pytest.mark.django_db
def test_wrong_passcode(client):
    res = client.post("/sign-in", {"name": "Eve", "passcode": "nope"})
    assert res.status_code == 403
    assert "interviewer" not in client.session


@pytest.mark.django_db
def test_sign_in_is_limited(client):
    for _ in range(10):
        client.post("/sign-in", {"name": "Eve", "passcode": "nope"})
    assert client.post("/sign-in", {"name": "Ada", "passcode": PASSCODE}).status_code == 429


@pytest.mark.django_db
def test_schedule_shows_the_candidate_link():
    client = interviewer()
    res = client.post("/interviews", {"candidate_name": "Grace", "position": "Engineer"}, follow=True)
    interview = Interview.objects.get()
    assert f"/i/{interview.id}/#k={key_of(interview)}" in res.content.decode()
    assert interview.room == f"interview-{interview.id}"


@pytest.mark.django_db
def test_signed_out_cannot_schedule(client):
    client.post("/interviews", {"candidate_name": "Grace", "position": "Engineer"})
    assert not Interview.objects.exists()


# ---- Tokens ----


def test_interviewer_token(interview):
    client = interviewer()
    c = claims(send(client, f"/api/interviews/{interview.id}/token"))
    assert c["room"] == interview.room
    assert c["sub"] == client.session["interviewer"]["id"]
    assert c["sub"].startswith("interviewer-")
    assert c["grants"] == purpleume.INTERVIEWER_GRANTS.to_dict()
    assert c["grants"]["message"] is True
    assert json.loads(c["metadata"]) == {"role": "interviewer"}
    assert c["exp"] - c["iat"] == purpleume.TOKEN_TTL


def test_candidate_token_with_the_key(interview, client):
    c = claims(send(client, f"/api/interviews/{interview.id}/token", {"key": key_of(interview)}))
    assert c["sub"] == f"candidate-{interview.id}"
    assert c["name"] == "Grace Hopper"
    assert c["grants"] == purpleume.CANDIDATE_GRANTS.to_dict()
    assert c["grants"]["message"] is False


def test_no_token_without_key_or_session(interview, client):
    assert send(client, f"/api/interviews/{interview.id}/token").status_code == 403
    assert send(client, f"/api/interviews/{interview.id}/token", {"key": "made-up"}).status_code == 403


def test_the_key_of_another_interview_does_not_work(interview, client):
    other = Interview.objects.create(candidate_name="Eve", position="Spy")
    assert send(client, f"/api/interviews/{interview.id}/token", {"key": key_of(other)}).status_code == 403


def test_no_token_after_the_end(interview, client):
    Interview.objects.filter(id=interview.id).update(finished_at="2026-01-01T00:00:00Z")
    assert send(client, f"/api/interviews/{interview.id}/token", {"key": key_of(interview)}).status_code == 410


@pytest.mark.django_db
def test_unknown_interview(client):
    assert send(client, "/api/interviews/0123456789/token").status_code == 404


def test_csrf_is_enforced(interview):
    client = HttpClient(enforce_csrf_checks=True)
    assert send(client, f"/api/interviews/{interview.id}/token", {"key": key_of(interview)}).status_code == 403
    token = client.get(f"/i/{interview.id}/").cookies["csrftoken"].value
    assert send(client, f"/api/interviews/{interview.id}/token", {"key": key_of(interview)}, HTTP_X_CSRFTOKEN=token).status_code == 200


# ---- Consent, scorecards, the summary ----


def test_consent_needs_the_key(interview, client):
    assert send(client, f"/api/interviews/{interview.id}/consent", {"key": "x", "consent": True}).status_code == 404
    assert send(client, f"/api/interviews/{interview.id}/consent", {"key": key_of(interview), "consent": "yes"}).status_code == 400
    assert send(client, f"/api/interviews/{interview.id}/consent", {"key": key_of(interview), "consent": True}).status_code == 200
    interview.refresh_from_db()
    assert interview.consent_at is not None


def test_scorecards_and_summary(interview):
    ada, bob = interviewer("Ada"), interviewer("Bob")
    assert send(ada, f"/api/interviews/{interview.id}/scorecard", {"scores": {"Communication": 4}, "notes": "clear"}, "put").status_code == 200
    assert send(bob, f"/api/interviews/{interview.id}/scorecard", {"scores": {"Communication": 5, "Collaboration": 3}, "notes": ""}, "put").status_code == 200
    # Saving again replaces the card.
    assert send(ada, f"/api/interviews/{interview.id}/scorecard", {"scores": {"Communication": 3}, "notes": "clear"}, "put").status_code == 200
    assert Scorecard.objects.count() == 2
    rows = {r["criterion"]: r for r in interview.summary()}
    assert rows["Communication"]["average"] == 4.0
    assert rows["Collaboration"]["average"] == 3.0
    assert rows["Role knowledge"]["average"] is None
    page = ada.get(f"/interview/{interview.id}/summary/").content.decode()
    assert "clear" in page and "Bob" in page


@pytest.mark.parametrize(
    "card",
    [
        {"scores": {"Charm": 5}, "notes": ""},
        {"scores": {"Communication": 6}, "notes": ""},
        {"scores": {"Communication": 2.5}, "notes": ""},
        {"scores": {"Communication": True}, "notes": ""},
        {"scores": {}, "notes": "x" * 5001},
    ],
)
def test_bad_scorecards_are_refused(interview, card):
    assert send(interviewer(), f"/api/interviews/{interview.id}/scorecard", card, "put").status_code == 400


def test_the_candidate_cannot_read_or_write_scorecards(interview, client):
    assert send(client, f"/api/interviews/{interview.id}/scorecard", {"scores": {}, "notes": ""}, "put").status_code == 401
    assert client.get(f"/interview/{interview.id}/summary/").status_code == 302
    assert client.get(f"/api/interviews/{interview.id}").status_code == 401


# ---- Recording ----


def test_recording_waits_for_consent(interview, monkeypatch):
    started = []
    monkeypatch.setattr(views, "start_recorder", started.append)
    client = interviewer()
    assert send(client, f"/api/interviews/{interview.id}/record").status_code == 409
    send(HttpClient(), f"/api/interviews/{interview.id}/consent", {"key": key_of(interview), "consent": True})
    assert send(client, f"/api/interviews/{interview.id}/record").json() == {"state": "starting"}
    assert started == [interview.room]
    # A second click while it starts does not start a second recorder.
    assert send(client, f"/api/interviews/{interview.id}/record").json() == {"state": "starting"}
    assert started == [interview.room]


def test_a_recorder_that_fails_is_reported(interview, monkeypatch):
    def fail(room):
        raise OSError("connection refused")

    monkeypatch.setattr(views, "start_recorder", fail)
    Interview.objects.filter(id=interview.id).update(consent_at="2026-01-01T00:00:00Z")
    res = send(interviewer(), f"/api/interviews/{interview.id}/record")
    assert res.status_code == 502
    interview.refresh_from_db()
    assert interview.recording_state == "failed"


def test_the_recorders_report(interview, client):
    path = "/api/recordings"
    report = {"room": interview.room, "files": ["candidate-camera.mkv", "candidate-microphone.mkv"]}
    assert send(client, path, report).status_code == 401
    assert send(client, path, report, HTTP_AUTHORIZATION="Bearer wrong-secret-000000").status_code == 401
    assert send(client, path, {"room": interview.room, "files": ["../etc/passwd"]}, HTTP_AUTHORIZATION=f"Bearer {RECORDER_SECRET}").status_code == 400
    assert send(client, path, report, HTTP_AUTHORIZATION=f"Bearer {RECORDER_SECRET}").status_code == 200
    interview.refresh_from_db()
    assert interview.recording_state == "done"
    assert interview.recording_files == report["files"]


# ---- Remove ----


class FakeParticipants:
    def __init__(self, fail=None):
        self.removed, self.fail = [], fail

    def remove(self, room, identity, **kwargs):
        if self.fail:
            raise self.fail
        self.removed.append((room, identity, kwargs))


def test_remove(interview, monkeypatch):
    fake = FakeParticipants()
    monkeypatch.setattr(purpleume, "rest", lambda: type("C", (), {"participants": fake})())
    client = interviewer()
    me = client.session["interviewer"]["id"]
    assert send(client, f"/api/interviews/{interview.id}/remove", {"identity": me}).status_code == 400
    assert send(client, f"/api/interviews/{interview.id}/remove", {"identity": "recorder"}).status_code == 400
    assert send(client, f"/api/interviews/{interview.id}/remove", {"identity": interview.candidate_identity}).status_code == 200
    # Without a ban: the candidate may come back.
    assert fake.removed == [(interview.room, interview.candidate_identity, {})]
    assert send(HttpClient(), f"/api/interviews/{interview.id}/remove", {"identity": "x"}).status_code == 401


def test_remove_someone_not_there(interview, monkeypatch):
    fake = FakeParticipants(fail=NotFoundError("not in the room", code="not_found"))
    monkeypatch.setattr(purpleume, "rest", lambda: type("C", (), {"participants": fake})())
    assert send(interviewer(), f"/api/interviews/{interview.id}/remove", {"identity": "candidate-x"}).status_code == 404


# ---- The webhook ----


def deliver(client, event_id, type_, data, secret=WEBHOOK_SECRET):
    raw = json.dumps({"id": event_id, "type": type_, "created": int(time.time()), "region": "global", "project": "prj_test", "apiVersion": "2026-11-01", "data": data}).encode()
    return client.post("/api/webhooks/purpleume", raw, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=sign_webhook(raw, secret))


def test_webhook_signature(interview, client):
    room = {"name": interview.room, "sid": "RM_1"}
    assert deliver(client, "evt_1", "room.finished", {"room": room}, secret="whsec_b3RoZXItc2VjcmV0LTAxMjM0NTY3ODk=").status_code == 400
    interview.refresh_from_db()
    assert interview.finished_at is None


def test_room_finished_ends_the_interview(interview, client):
    room = {"name": interview.room, "sid": "RM_1"}
    assert deliver(client, "evt_1", "room.finished", {"room": room}).status_code == 200
    interview.refresh_from_db()
    assert interview.finished_at is not None
    assert send(client, f"/api/interviews/{interview.id}/token", {"key": key_of(interview)}).status_code == 410


def test_the_recorder_joining_and_repeats(interview, client):
    Interview.objects.filter(id=interview.id).update(recording_state="starting")
    data = {"room": {"name": interview.room, "sid": "RM_1"}, "participant": {"sid": "PA_1", "identity": "recorder"}}
    assert deliver(client, "evt_2", "participant.joined", data).status_code == 200
    interview.refresh_from_db()
    assert interview.recording_state == "recording"
    # The same event again is skipped: a state set meanwhile is not changed back.
    Interview.objects.filter(id=interview.id).update(recording_state="starting")
    assert deliver(client, "evt_2", "participant.joined", data).status_code == 200
    interview.refresh_from_db()
    assert interview.recording_state == "starting"


def test_the_page_never_contains_the_secret(interview):
    assert SECRET not in interviewer().get(f"/interview/{interview.id}/").content.decode()
