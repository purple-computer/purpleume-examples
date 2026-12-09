import pytest
from django.test import Client as HttpClient

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
WEBHOOK_SECRET = "whsec_test_random_chat_django"


@pytest.fixture(autouse=True)
def secrets(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.PURPLEUME_WEBHOOK_SECRET = WEBHOOK_SECRET
    settings.TRUST_PROXY = False


@pytest.fixture(autouse=True)
def fresh_cache():
    from django.core.cache import cache

    cache.clear()


class FakeParticipants:
    def __init__(self, fail=None):
        self.removed, self.fail = [], fail

    def remove(self, room, identity, *, ban=False, region=None):
        if self.fail:
            raise self.fail
        self.removed.append((room, identity, ban))


@pytest.fixture
def purpleume_rest(monkeypatch):
    """Stands in for the REST API: records removals instead of sending them."""
    from chat import calls

    fake = FakeParticipants()
    monkeypatch.setattr(calls, "client", lambda: type("FakeClient", (), {"participants": fake})())
    return fake


def visitor(ip="203.0.113.7"):
    """A browser that accepted the rules: a session with a visitor id."""
    client = HttpClient(REMOTE_ADDR=ip)
    client.post("/agree/", {"adult": "yes"})
    return client
