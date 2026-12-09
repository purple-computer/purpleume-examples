import json

import pytest
from purpleume import NotFoundError

from webinar.models import StageQuestion

from .conftest import ROOM, attendee, presenter

pytestmark = pytest.mark.django_db
Q = {"key": "attendee-0123456789ab:q1", "text": "Will the slides be shared?", "asker": "Aiko"}


def post(client, path, body):
    return client.post(path, data=json.dumps(body), content_type="application/json")


def test_a_presenter_approves_and_the_room_hears_it(purpleume_rest):
    client, _ = presenter()
    res = post(client, "/api/stage/", Q)
    assert res.status_code == 200 and res.json()["sent"] is True
    (room, topic, payload), = purpleume_rest.sent
    assert (room, topic) == (ROOM, "stage")
    assert json.loads(payload) | {"at": 0} == {**Q, "votes": 0, "at": 0}


def test_approving_twice_sends_once(purpleume_rest):
    client, _ = presenter()
    post(client, "/api/stage/", Q)
    assert post(client, "/api/stage/", Q).json()["sent"] is False
    assert len(purpleume_rest.sent) == 1


def test_attendees_cannot_approve(purpleume_rest):
    assert post(attendee(), "/api/stage/", Q).status_code == 403
    assert purpleume_rest.sent == []


def test_a_bad_key_is_refused(purpleume_rest):
    client, _ = presenter()
    assert post(client, "/api/stage/", {**Q, "key": "presenter-1:x"}).status_code == 400
    assert post(client, "/api/stage/", {"key": Q["key"]}).status_code == 400


def test_a_room_that_is_not_open_keeps_the_question(purpleume_rest):
    purpleume_rest.fail = NotFoundError("room not open", code="not_found")
    client, _ = presenter()
    assert post(client, "/api/stage/", Q).status_code == 200
    assert StageQuestion.objects.filter(key=Q["key"]).exists()


def test_late_pages_read_the_stage(purpleume_rest):
    client, _ = presenter()
    post(client, "/api/stage/", Q)
    questions = attendee().get("/api/stage/").json()["questions"]
    assert [q["key"] for q in questions] == [Q["key"]]


def test_one_vote_per_identity(purpleume_rest):
    client, _ = presenter()
    post(client, "/api/stage/", Q)
    aiko, ben = attendee("Aiko"), attendee("Ben")
    assert post(aiko, "/api/vote/", {"key": Q["key"]}).json() == {"key": Q["key"], "votes": 1}
    assert post(aiko, "/api/vote/", {"key": Q["key"]}).status_code == 409
    assert post(ben, "/api/vote/", {"key": Q["key"]}).json()["votes"] == 2
    assert [(t, json.loads(p)) for _, t, p in purpleume_rest.sent[1:]] == [
        ("votes", {"key": Q["key"], "votes": 1}),
        ("votes", {"key": Q["key"], "votes": 2}),
    ]
    assert attendee().get("/api/stage/").json()["questions"][0]["votes"] == 2


def test_votes_only_for_questions_on_stage(purpleume_rest):
    assert post(attendee(), "/api/vote/", {"key": Q["key"]}).status_code == 404


def test_the_stage_needs_a_session(client):
    assert client.get("/api/stage/").status_code == 401
