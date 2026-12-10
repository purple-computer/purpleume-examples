"""Starting a reading, the token, the webhook and the charge, with a test database.

The purpleUMe REST API is replaced by a fake that records what would be sent;
tokens are signed for real with a test secret (signing needs no network).
"""

import hashlib
import hmac
import json
import time
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client
from django.utils import timezone
from purpleume import decode_token, parse_event

from readings import purpleume as pu
from readings import service
from readings.models import LedgerEntry, Presence, ProcessedEvent, Reader, Reading, Wallet

SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
WHSEC = "whsec_test_fortune_telling_django"

pytestmark = pytest.mark.django_db


class FakeApi:
    """Stands in for purpleume.Client: records removals and closes, and lists events."""

    def __init__(self):
        self.calls = []
        self.events = []
        outer = self

        class Participants:
            def remove(self, room, identity, *, ban=False, region=None):
                outer.calls.append(("remove", room, identity))

        class Rooms:
            def close(self, room, *, region=None):
                outer.calls.append(("close", room))

        class Events:
            def list_all(self, *, type=None, since=None, limit=None):
                return iter(outer.events)

        self.participants, self.rooms, self.events_api = Participants(), Rooms(), Events()


@pytest.fixture(autouse=True)
def api(settings, monkeypatch):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.PURPLEUME_WEBHOOK_SECRET = WHSEC
    monkeypatch.setattr(pu, "_signer", None)
    fake = FakeApi()
    monkeypatch.setattr(pu, "client", lambda: Facade(fake))
    cache.clear()
    return fake


class Facade:
    """What service.py sees as purpleume.Client."""

    def __init__(self, fake):
        self.participants, self.rooms, self.events = fake.participants, fake.rooms, fake.events_api


@pytest.fixture
def mika():
    return get_user_model().objects.get(username="mika")


@pytest.fixture
def luna():
    reader = Reader.objects.get(user__username="luna")
    service.reader_heartbeat(reader, True)
    return reader


def browser(user):
    c = Client()
    c.force_login(user)
    return c


def post(c, path, body=None):
    return c.post(path, data=json.dumps(body or {}), content_type="application/json")


def start(mika, luna) -> Reading:
    res = post(browser(mika), "/api/readings/", {"reader": luna.pk})
    assert res.status_code == 201, res.content
    return Reading.objects.get(pk=res.json()["id"])


def event(event_id, type_, room, identity, sid, created, duration=None):
    data = {"room": {"name": room, "sid": "RM_1"}, "participant": {"sid": sid, "identity": identity}}
    if duration is not None:
        data |= {"reason": "left", "durationSeconds": duration}
    return {"id": event_id, "type": type_, "created": created, "region": "global", "project": "prj_1", "apiVersion": "2026-11-01", "data": data}


def sign(body: bytes, secret=WHSEC) -> str:
    t = int(time.time())
    return f"t={t},v1=" + hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()


def deliver(payload, secret=WHSEC):
    body = json.dumps(payload).encode()
    return Client().post("/webhooks/purpleume/", data=body, content_type="application/json", HTTP_PURPLEUME_SIGNATURE=sign(body, secret))


def both_in_the_room(reading, start_at, end_at):
    """Events for a reading in which the two were together from start_at to end_at."""
    room, c, r = reading.room, f"user-{reading.client_id}", f"user-{reading.reader.user_id}"
    return [
        event("ev_1", "participant.joined", room, c, "PA_c", start_at),
        event("ev_2", "participant.joined", room, r, "PA_r", start_at),
        event("ev_3", "participant.left", room, c, "PA_c", end_at, end_at - start_at),
        event("ev_4", "participant.left", room, r, "PA_r", end_at, end_at - start_at),
    ]


def test_healthz_and_pages(client, mika, luna):
    assert client.get("/healthz").status_code == 200
    assert b"Sign in" in client.get("/").content
    page = browser(mika).get("/").content.decode()
    assert "Luna" in page and "1.50 USD a minute" in page and "10.00 USD" in page and "pum_sk_" not in page
    assert "Available for new readings" in browser(luna.user).get("/").content.decode()


def test_the_api_needs_a_signed_in_user_and_csrf(client, mika, luna):
    assert post(client, "/api/readings/", {"reader": luna.pk}).status_code == 401
    c = Client(enforce_csrf_checks=True)
    c.force_login(mika)
    assert post(c, "/api/readings/", {"reader": luna.pk}).status_code == 403


def test_a_reading_lasts_as_long_as_the_balance_covers(mika, luna):
    reading = start(mika, luna)
    assert (reading.rate_cents, reading.max_minutes) == (150, 6)  # 10.00 at 1.50 a minute
    assert reading.room == f"reading-{reading.id}"


def test_a_reading_needs_an_available_reader_a_balance_and_one_at_a_time(mika, luna):
    service.reader_heartbeat(luna, False)
    assert post(browser(mika), "/api/readings/", {"reader": luna.pk}).json()["error"] == "unavailable"
    service.reader_heartbeat(luna, True)
    Wallet.objects.filter(user=mika).update(balance_cents=149)
    assert post(browser(mika), "/api/readings/", {"reader": luna.pk}).json()["error"] == "balance"
    Wallet.objects.filter(user=mika).update(balance_cents=1000)
    start(mika, luna)
    assert post(browser(mika), "/api/readings/", {"reader": luna.pk}).json()["error"] == "open_reading"
    other = get_user_model().objects.create(username="ken")
    service.credit(other, 1000)
    assert post(browser(other), "/api/readings/", {"reader": luna.pk}).json()["error"] == "busy"


def test_only_the_two_get_a_token_for_the_readings_room(mika, luna):
    reading = start(mika, luna)
    res = post(browser(mika), f"/api/readings/{reading.id}/token/")
    claims = decode_token(res.json()["token"]).claims
    assert claims["room"] == reading.room and claims["sub"] == f"user-{mika.pk}" and claims["name"] == "Mika"
    assert claims["moderation"] is True and claims["exp"] - claims["iat"] == pu.TOKEN_TTL
    assert claims["grants"] == {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": False}
    reader_token = post(browser(luna.user), f"/api/readings/{reading.id}/token/").json()["token"]
    assert decode_token(reader_token).claims["sub"] == f"user-{luna.user_id}"
    stranger = get_user_model().objects.create(username="kim")
    assert post(browser(stranger), f"/api/readings/{reading.id}/token/").status_code == 404
    assert browser(stranger).get(f"/readings/{reading.id}/").status_code == 404


def test_the_webhook_counts_the_minutes_and_ending_charges_them(api, mika, luna):
    reading = start(mika, luna)
    now = int(time.time())
    events = both_in_the_room(reading, now - 150, now - 5)  # 145 seconds together
    for e in events[:2]:
        assert deliver(e).status_code == 204
    status = browser(mika).get(f"/api/readings/{reading.id}/").json()
    assert status["state"] == "open" and 140 <= status["secondsTogether"] <= 160  # still counting while open
    assert post(browser(luna.user), f"/api/readings/{reading.id}/end/").status_code == 204
    assert ("close", reading.room) in api.calls
    assert post(browser(mika), f"/api/readings/{reading.id}/token/").status_code == 409  # no new token after the end
    for e in events[2:]:
        assert deliver(e).status_code == 204
    reading.refresh_from_db()
    assert reading.end_reason == "ended_by_reader"
    assert (reading.seconds_together, reading.charged_minutes, reading.charged_cents) == (145, 3, 450)
    assert Wallet.objects.get(user=mika).balance_cents == 550
    status = browser(mika).get(f"/api/readings/{reading.id}/").json()
    assert status["state"] == "settled" and status["balanceCents"] == 550


def test_a_repeated_delivery_is_applied_once_and_bad_signatures_are_refused(mika, luna):
    reading = start(mika, luna)
    e = both_in_the_room(reading, 1000, 1100)[0]
    assert deliver(e).status_code == 204
    assert deliver(e).status_code == 204
    assert ProcessedEvent.objects.count() == 1 and Presence.objects.count() == 1
    assert deliver(both_in_the_room(reading, 1000, 1100)[1], secret="whsec_wrong").status_code == 400
    assert Presence.objects.count() == 1


def test_events_for_other_rooms_are_ignored(mika, luna):
    assert deliver(event("ev_x", "participant.joined", "lobby", "user-9", "PA_x", 1000)).status_code == 204
    assert Presence.objects.count() == 0


def test_the_client_is_removed_when_the_balance_is_used_up(api, mika, luna):
    Wallet.objects.filter(user=mika).update(balance_cents=300)  # two minutes
    reading = start(mika, luna)
    now = int(time.time())
    for e in both_in_the_room(reading, now - 125, now)[:2]:
        deliver(e)
    reading.refresh_from_db()
    assert reading.end_reason == "balance"
    assert api.calls[:2] == [("remove", reading.room, f"user-{mika.pk}"), ("close", reading.room)]
    service.check(reading, now=time.time() + 120)  # the left events never came: charge after a minute
    reading.refresh_from_db()
    assert reading.charged_minutes == 2 and Wallet.objects.get(user=mika).balance_cents == 0


def test_a_short_reading_costs_nothing(mika, luna):
    reading = start(mika, luna)
    now = int(time.time())
    for e in both_in_the_room(reading, now - 20, now):
        deliver(e)
    post(browser(mika), f"/api/readings/{reading.id}/end/")
    reading.refresh_from_db()
    assert reading.charged_cents == 0 and Wallet.objects.get(user=mika).balance_cents == 1000
    assert not LedgerEntry.objects.filter(reading=reading).exists()


def test_charging_twice_charges_once(mika, luna):
    reading = start(mika, luna)
    Reading.objects.filter(pk=reading.pk).update(ended_at=timezone.now())
    reading.refresh_from_db()
    assert service.settle(reading, 2, 100) is True
    assert service.settle(reading, 2, 100) is False
    assert Wallet.objects.get(user=mika).balance_cents == 700


def test_catch_up_applies_missed_events_from_the_events_api(api, mika, luna):
    reading = start(mika, luna)
    now = int(time.time())
    api.events.extend(parse_event(e) for e in both_in_the_room(reading, now - 200, now - 100))
    assert service.catch_up(timezone.now() - timedelta(hours=1)) == 4
    assert service.catch_up(timezone.now() - timedelta(hours=1)) == 0  # already applied
    Reading.objects.filter(pk=reading.pk).update(ended_at=timezone.now())
    service.sweep()
    reading.refresh_from_db()
    assert reading.charged_minutes == 2


def test_an_empty_room_ends_and_settles_from_the_sweep(mika, luna):
    reading = start(mika, luna)
    now = int(time.time())
    for e in both_in_the_room(reading, now - 200, now - 150):
        deliver(e)
    service.sweep()
    reading.refresh_from_db()
    assert reading.end_reason == "empty"
    service.sweep()
    reading.refresh_from_db()
    assert reading.charged_minutes == 1


def test_the_ledger_can_be_topped_up(mika):
    service.credit(mika, 500, "card payment")
    assert Wallet.objects.get(user=mika).balance_cents == 1500
    assert LedgerEntry.objects.filter(wallet__user=mika).count() == 2
