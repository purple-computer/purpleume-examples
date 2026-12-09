import json

import pytest
from django.contrib.auth.models import User
from django.test import Client as HttpClient

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
SITE = "https://shop.example.com"


@pytest.fixture(autouse=True)
def settings_for_tests(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.ALLOWED_ORIGINS = [SITE]
    settings.TRUST_PROXY = False


@pytest.fixture(autouse=True)
def fresh_cache():
    from django.core.cache import cache

    cache.clear()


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
    from support import calls

    fake = FakeRooms()
    monkeypatch.setattr(calls, "client", lambda: type("FakeClient", (), {"rooms": fake})())
    return fake


class Widget:
    """The widget on SITE: JSON POSTs with that Origin, no cookies."""

    def __init__(self, origin=SITE, ip="203.0.113.7"):
        self.http = HttpClient(enforce_csrf_checks=True, REMOTE_ADDR=ip)
        self.origin = origin
        self.ticket = None

    def post(self, path, payload=None):
        return self.http.post(f"/api/visitor/{path}/", data=json.dumps(payload or {}), content_type="application/json", HTTP_ORIGIN=self.origin)

    def call(self, name="Ada", page=SITE + "/pricing"):
        res = self.post("call", {"name": name, "page": page})
        if res.status_code == 200:
            self.ticket = res.json()
        return res

    def wait(self):
        return self.post("wait", self.ticket)

    def end(self):
        return self.post("end", self.ticket)


def agent(username="sam", staff=True):
    user = User.objects.create_user(username, password="pw-not-used-1", is_staff=staff, first_name=username.title())
    client = HttpClient()
    client.force_login(user)
    return user, client


def agent_post(client, path, payload):
    return client.post(f"/api/agent/{path}/", data=json.dumps(payload), content_type="application/json")
