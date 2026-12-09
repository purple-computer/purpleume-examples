import pytest
from django.contrib.auth.models import Group, User
from django.test import Client as HttpClient
from django.utils import timezone

from clinic.models import Appointment

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
WEBHOOK_SECRET = "whsec_test_telehealth_django"


@pytest.fixture(autouse=True)
def secrets(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.PURPLEUME_WEBHOOK_SECRET = WEBHOOK_SECRET


class FakeRooms:
    def __init__(self, fail=None):
        self.closed, self.fail = [], fail

    def close(self, room, *, region=None):
        if self.fail:
            raise self.fail
        self.closed.append(room)


@pytest.fixture
def purpleume_rest(monkeypatch):
    """Stands in for the REST API: records closed rooms instead of closing them."""
    from clinic import calls

    fake = FakeRooms()
    monkeypatch.setattr(calls, "client", lambda: type("FakeClient", (), {"rooms": fake})())
    return fake


def make_clinician(username="dr-ito"):
    user = User.objects.create_user(username, password="pw-not-used-1", first_name="Aki", last_name="Ito")
    user.groups.add(Group.objects.get(name="Clinicians"))
    return user


def signed_in(user, csrf=False):
    client = HttpClient(enforce_csrf_checks=csrf)
    client.force_login(user)
    return client


@pytest.fixture
def clinician(db):
    return make_clinician()


@pytest.fixture
def appointment(clinician):
    return Appointment.objects.create(patient_name="Mina Sato", clinician=clinician, starts_at=timezone.now())
