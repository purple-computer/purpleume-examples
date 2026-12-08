import pytest
from django.contrib.auth.models import User
from django.test import Client as HttpClient
from purpleume import NotFoundError, decode_token

from rooms import signals
from rooms.grants import ROLE_GRANTS, TOKEN_TTL
from rooms.models import Membership, Room

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"


@pytest.fixture(autouse=True)
def api_secret(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    from rooms import views

    views._signer = None
    yield
    views._signer = None


@pytest.fixture
def room(db):
    return Room.objects.create(slug="standup", name="team-standup", title="Stand-up", max_resolution="720p")


def member(room, username, role):
    user = User.objects.create_user(username, password="pw-not-used-1")
    Membership.objects.create(user=user, room=room, role=role)
    return user


def signed_in(user, csrf=False):
    client = HttpClient(enforce_csrf_checks=csrf)
    client.force_login(user)
    return client


def claims_of(response):
    assert response.status_code == 200, response.content
    return decode_token(response.json()["token"]).claims


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_signed_out_gets_401(client, room):
    assert client.post("/api/rooms/standup/token/").status_code == 401


def test_get_is_not_allowed(room):
    assert signed_in(member(room, "ada", "host")).get("/api/rooms/standup/token/").status_code == 405


@pytest.mark.parametrize("role", ["host", "speaker", "viewer"])
def test_each_role_gets_its_grants(room, role):
    user = member(room, f"user-{role}", role)
    res = signed_in(user).post("/api/rooms/standup/token/")
    assert res["Cache-Control"].startswith("max-age=0")
    claims = claims_of(res)
    assert claims["room"] == "team-standup"
    assert claims["sub"] == f"user-{user.pk}"
    assert claims["exp"] - claims["iat"] == TOKEN_TTL
    assert claims["grants"] == ROLE_GRANTS[role].to_dict()
    assert claims.get("maxResolution", "720p") == "720p"


def test_viewers_cannot_publish(room):
    claims = claims_of(signed_in(member(room, "viv", "viewer")).post("/api/rooms/standup/token/"))
    assert claims["grants"]["publish"] is False


def test_non_members_get_404(room):
    outsider = User.objects.create_user("eve", password="pw-not-used-1")
    assert signed_in(outsider).post("/api/rooms/standup/token/").status_code == 404
    assert signed_in(outsider).get("/rooms/standup/").status_code == 404


def test_csrf_is_enforced(room):
    client = signed_in(member(room, "ada", "host"), csrf=True)
    assert client.post("/api/rooms/standup/token/").status_code == 403
    page = client.get("/rooms/standup/")
    token = page.cookies["csrftoken"].value
    assert client.post("/api/rooms/standup/token/", HTTP_X_CSRFTOKEN=token).status_code == 200


def test_max_resolution_comes_from_the_room(room):
    room.max_resolution = "audio"
    room.save()
    assert claims_of(signed_in(member(room, "ada", "host")).post("/api/rooms/standup/token/"))["maxResolution"] == "audio"


def test_without_the_secret_the_view_says_so(room, settings):
    settings.PURPLEUME_API_SECRET = ""
    assert signed_in(member(room, "ada", "host")).post("/api/rooms/standup/token/").status_code == 500


class FakeParticipants:
    def __init__(self, fail=None):
        self.removed, self.fail = [], fail

    def remove(self, room, identity, **kwargs):
        if self.fail:
            raise self.fail
        self.removed.append((room, identity))


@pytest.mark.django_db(transaction=True)
def test_deleting_a_membership_removes_the_participant(monkeypatch):
    room = Room.objects.create(slug="standup", name="team-standup", title="Stand-up")
    user = member(room, "ada", "speaker")
    fake = FakeParticipants()
    monkeypatch.setattr(signals, "Client", lambda secret: type("C", (), {"participants": fake})())
    Membership.objects.get(user=user).delete()
    assert fake.removed == [("team-standup", f"user-{user.pk}")]
    # The next token request is refused.
    assert signed_in(user).post("/api/rooms/standup/token/").status_code == 404


@pytest.mark.django_db(transaction=True)
def test_removing_someone_who_is_not_in_the_room_is_fine(monkeypatch):
    room = Room.objects.create(slug="standup", name="team-standup", title="Stand-up")
    user = member(room, "ada", "speaker")
    fake = FakeParticipants(fail=NotFoundError("not in the room", code="not_found"))
    monkeypatch.setattr(signals, "Client", lambda secret: type("C", (), {"participants": fake})())
    Membership.objects.get(user=user).delete()
    assert not Membership.objects.exists()
