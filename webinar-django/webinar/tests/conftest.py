import pytest
from django.contrib.auth.models import Group, User
from django.test import Client as HttpClient

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
WEBHOOK_SECRET = "whsec_test_webinar_django"
ROOM = "webinar-test"


@pytest.fixture(autouse=True)
def secrets(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.PURPLEUME_WEBHOOK_SECRET = WEBHOOK_SECRET
    settings.WEBINAR_ROOM = ROOM


class FakeRooms:
    def __init__(self):
        self.sent, self.fail = [], None

    def send_message(self, room, payload, *, topic=None, to=None, region=None):
        if self.fail:
            raise self.fail
        self.sent.append((room, topic, payload))


@pytest.fixture
def purpleume_rest(monkeypatch):
    """Stands in for the REST API: records server messages instead of sending them."""
    from webinar import calls

    fake = FakeRooms()
    monkeypatch.setattr(calls, "client", lambda: type("FakeClient", (), {"rooms": fake})())
    return fake


def attendee(name="Aiko"):
    client = HttpClient()
    client.post("/join/", {"name": name})
    return client


def presenter(username="pat", staff=True):
    user = User.objects.create_user(username, password="pw-not-used-1", first_name="Pat")
    if staff:
        user.is_staff = True
        user.save()
    else:
        user.groups.add(Group.objects.get(name="Presenters"))
    client = HttpClient()
    client.force_login(user)
    return client, user
