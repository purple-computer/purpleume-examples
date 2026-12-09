import hashlib
import hmac
import json
import time
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.test import Client as HttpClient
from django.utils import timezone
from purpleume import NotFoundError, decode_token

from consultations import checkout, purpleume, rules
from consultations.models import Booking, Slot, StripeEvent

# Made-up secrets in the right format: these tests never call purpleUMe or Stripe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
PASSCODE = "consultant passcode 2026"
WHSEC = "whsec_dGVzdC13ZWJob29rLXNlY3JldC0wMTIzNDU2Nzg5"

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def config(settings):
    settings.PURPLEUME_API_SECRET = SECRET
    settings.CONSULTANT_PASSCODE = PASSCODE
    settings.STRIPE_SECRET_KEY = "sk_test_made_up"
    settings.STRIPE_WEBHOOK_SECRET = WHSEC
    settings.CRON_SECRET = ""
    purpleume.reset()
    cache.clear()
    yield
    purpleume.reset()


class FakeSessions:
    """Stands in for Stripe's checkout.sessions."""

    def __init__(self):
        self.created = []

    def create(self, params, options):
        self.created.append((params, options))
        n = len(self.created)
        return SimpleNamespace(id=f"cs_test_{n}", url=f"https://checkout.stripe.test/c/{n}")


@pytest.fixture
def stripe_fake(monkeypatch):
    sessions = FakeSessions()
    fake = SimpleNamespace(v1=SimpleNamespace(checkout=SimpleNamespace(sessions=sessions)))
    monkeypatch.setattr(checkout, "client", lambda: fake)
    return sessions


class FakeRooms:
    def __init__(self, fail=None):
        self.closed, self.fail = [], fail

    def close(self, room):
        if self.fail:
            raise self.fail
        self.closed.append(room)


@pytest.fixture
def rooms(monkeypatch):
    fake = FakeRooms()
    monkeypatch.setattr(purpleume, "rest", lambda: SimpleNamespace(rooms=fake))
    return fake


def send(client, method, path, data=None):
    return getattr(client, method)(path, json.dumps(data if data is not None else {}), content_type="application/json")


def consultant():
    client = HttpClient()
    assert send(client, "post", "/api/consultant/session", {"passcode": PASSCODE}).status_code == 200
    return client


def make_slot(minutes_from_now=60, minutes=30, price=3000):
    start = timezone.now() + timedelta(minutes=minutes_from_now)
    return Slot.objects.create(start=start, end=start + timedelta(minutes=minutes), price=price)


def stripe_post(client, event: dict, secret=WHSEC, timestamp=None):
    """Delivers a webhook signed the way Stripe signs: HMAC-SHA256 of "<t>.<body>"."""
    payload = json.dumps(event).encode()
    t = timestamp or int(time.time())
    sig = hmac.new(secret.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()
    return client.post("/api/webhooks/stripe", payload, content_type="application/json", headers={"Stripe-Signature": f"t={t},v1={sig}"})


def completed(booking, session_id=None, event_id="evt_1", paid=True):
    return {
        "id": event_id,
        "object": "event",
        "type": "checkout.session.completed",
        "data": {"object": {"id": session_id or booking.checkout_session_id, "object": "checkout.session", "payment_status": "paid" if paid else "unpaid", "metadata": {"bookingId": str(booking.id)}}},
    }


def booked(stripe_fake, slot, name="Ana"):
    """A client who booked `slot` and is in Stripe Checkout now."""
    client = HttpClient()
    res = send(client, "post", "/api/bookings", {"slotId": str(slot.id), "name": name})
    assert res.status_code == 201, res.content
    return client, Booking.objects.get(id=res.json()["bookingId"])


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_pages(client):
    for path in ["/", "/consultant", "/booking/00000000-0000-0000-0000-000000000000", "/consultant/booking/00000000-0000-0000-0000-000000000000"]:
        assert client.get(path).status_code == 200


# ---- The rules ----


def test_token_decision():
    now = timezone.now()
    start, end = now + timedelta(minutes=10), now + timedelta(minutes=40)
    assert rules.token_decision("pending", start, end, now).error == "not_paid"
    assert rules.token_decision("paid", start, end, now).error == "too_early"
    assert rules.token_decision("paid", start, end, now + timedelta(minutes=5)).ttl == 600
    # Never past the end of the slot.
    assert rules.token_decision("paid", start, end, end - timedelta(seconds=90)).ttl == 90
    late = rules.token_decision("paid", start, end, end - timedelta(seconds=30))
    assert (late.ok, late.status, late.error) == (False, 409, "ended")


def test_slot_error():
    now = timezone.now()
    soon = now + timedelta(hours=1)
    assert rules.slot_error(soon, 30, 3000, now) is None
    assert rules.slot_error(now - timedelta(minutes=1), 30, 3000, now) == "The start must be in the future."
    assert rules.slot_error(now + timedelta(days=91), 30, 3000, now) == "The start must be within 90 days."
    assert "minutes" in rules.slot_error(soon, 10, 3000, now)
    assert "price" in rules.slot_error(soon, 30, 49, now)
    assert "price" in rules.slot_error(soon, 30, True, now)


# ---- The consultant ----


def test_consultant_sign_in():
    client = HttpClient()
    assert client.get("/api/consultant/session").json() == {"signedIn": False}
    assert send(client, "post", "/api/consultant/session", {"passcode": "wrong"}).status_code == 401
    assert client.get("/api/consultant/slots").status_code == 401
    assert send(client, "post", "/api/consultant/session", {"passcode": PASSCODE}).status_code == 200
    assert client.get("/api/consultant/session").json() == {"signedIn": True}
    assert client.delete("/api/consultant/session").status_code == 204
    assert client.get("/api/consultant/session").json() == {"signedIn": False}


def test_changing_the_passcode_signs_out(settings):
    client = consultant()
    settings.CONSULTANT_PASSCODE = "another passcode 2027"
    assert client.get("/api/consultant/session").json() == {"signedIn": False}


def test_sign_in_is_limited():
    client = HttpClient()
    for _ in range(10):
        send(client, "post", "/api/consultant/session", {"passcode": "wrong"})
    assert send(client, "post", "/api/consultant/session", {"passcode": PASSCODE}).status_code == 429


def test_short_passcode(settings):
    settings.CONSULTANT_PASSCODE = "short"
    res = HttpClient().get("/api/consultant/session")
    assert res.status_code == 500
    assert "CONSULTANT_PASSCODE" in res.json()["error"]


def test_publish_and_remove_slots():
    client = consultant()
    start = (timezone.now() + timedelta(hours=2)).isoformat()
    res = send(client, "post", "/api/consultant/slots", {"start": start, "minutes": 30, "price": 3000})
    assert res.status_code == 201
    slot_id = res.json()["id"]
    assert send(client, "post", "/api/consultant/slots", {"start": start, "minutes": 30, "price": 3000}).status_code == 409
    assert send(client, "post", "/api/consultant/slots", {"start": "tomorrow", "minutes": 30, "price": 3000}).status_code == 400
    slots = client.get("/api/consultant/slots").json()["slots"]
    assert [(s["id"], s["booking"], s["currency"]) for s in slots] == [(slot_id, None, "usd")]
    assert client.delete(f"/api/consultant/slots/{slot_id}").status_code == 204
    assert client.delete(f"/api/consultant/slots/{slot_id}").status_code == 404


# ---- Booking and paying ----


def test_book_holds_the_slot(stripe_fake):
    slot = make_slot()
    client, booking = booked(stripe_fake, slot, "  Ana  Lee ")
    assert booking.status == "pending"
    assert booking.client_name == "Ana Lee"
    assert booking.room.startswith("consultation-")
    assert booking.checkout_session_id == "cs_test_1"
    params, options = stripe_fake.created[0]
    assert params["line_items"][0]["price_data"]["unit_amount"] == 3000
    assert params["metadata"] == {"bookingId": str(booking.id)}
    assert params["success_url"].endswith(f"/booking/{booking.id}")
    assert options == {"idempotency_key": f"checkout-{booking.id}"}
    # The slot is no longer offered, and nobody else can take it.
    assert HttpClient().get("/api/slots").json() == {"slots": []}
    res = send(HttpClient(), "post", "/api/bookings", {"slotId": str(slot.id), "name": "Bo"})
    assert res.status_code == 409
    view = client.get(f"/api/bookings/{booking.id}?as=client").json()
    assert view["status"] == "pending"
    assert view["checkoutUrl"] == "https://checkout.stripe.test/c/1"
    # Not paid: no token.
    assert send(client, "post", f"/api/bookings/{booking.id}/token?as=client").json() == {"error": "not_paid"}


def test_book_checks(stripe_fake):
    slot = make_slot()
    client = HttpClient()
    assert send(client, "post", "/api/bookings", {"slotId": str(slot.id), "name": " "}).status_code == 400
    assert send(client, "post", "/api/bookings", {"slotId": "nope", "name": "Ana"}).status_code == 404
    past = make_slot(minutes_from_now=-10)
    assert send(client, "post", "/api/bookings", {"slotId": str(past.id), "name": "Ana"}).status_code == 404


def test_missing_stripe_key_holds_nothing(settings):
    settings.STRIPE_SECRET_KEY = ""
    slot = make_slot()
    res = send(HttpClient(), "post", "/api/bookings", {"slotId": str(slot.id), "name": "Ana"})
    assert res.status_code == 500
    assert "STRIPE_SECRET_KEY" in res.json()["error"]
    assert not Booking.objects.exists()


def test_failed_checkout_releases_the_slot(monkeypatch):
    def broken():
        raise RuntimeError("stripe is down")

    monkeypatch.setattr(checkout, "create_checkout", lambda *a: broken())
    slot = make_slot()
    with pytest.raises(RuntimeError):
        send(HttpClient(raise_request_exception=True), "post", "/api/bookings", {"slotId": str(slot.id), "name": "Ana"})
    assert Booking.objects.get().status == "expired"
    assert len(HttpClient().get("/api/slots").json()["slots"]) == 1


def test_the_webhook_makes_a_booking_paid(stripe_fake):
    slot = make_slot(minutes_from_now=3)
    client, booking = booked(stripe_fake, slot)
    res = stripe_post(HttpClient(), completed(booking))
    assert res.status_code == 200
    booking.refresh_from_db()
    assert booking.status == "paid"
    # The same delivery again changes nothing.
    assert stripe_post(HttpClient(), completed(booking)).status_code == 200
    assert StripeEvent.objects.count() == 1

    c = decode_token(send(client, "post", f"/api/bookings/{booking.id}/token?as=client").json()["token"]).claims
    assert c["room"] == booking.room
    assert c["sub"] == "client"
    assert c["name"] == "Ana"
    assert c["grants"] == purpleume.GRANTS.to_dict()
    assert c["moderation"] is True
    assert c["exp"] - c["iat"] == 600
    c = decode_token(send(consultant(), "post", f"/api/bookings/{booking.id}/token?as=consultant").json()["token"]).claims
    assert (c["sub"], c["name"]) == ("consultant", "Consultant")


def test_webhook_signature_is_checked(stripe_fake):
    slot = make_slot()
    _, booking = booked(stripe_fake, slot)
    assert stripe_post(HttpClient(), completed(booking), secret="whsec_wrong").status_code == 400
    assert stripe_post(HttpClient(), completed(booking), timestamp=int(time.time()) - 3600).status_code == 400
    res = HttpClient().post("/api/webhooks/stripe", json.dumps(completed(booking)), content_type="application/json")
    assert res.status_code == 400
    booking.refresh_from_db()
    assert booking.status == "pending"


def test_webhook_needs_the_right_session(stripe_fake):
    slot = make_slot()
    _, booking = booked(stripe_fake, slot)
    stripe_post(HttpClient(), completed(booking, session_id="cs_test_other"))
    stripe_post(HttpClient(), completed(booking, event_id="evt_2", paid=False))
    booking.refresh_from_db()
    assert booking.status == "pending"


def test_expired_checkout_releases_the_slot(stripe_fake):
    slot = make_slot()
    client, booking = booked(stripe_fake, slot)
    event = completed(booking)
    event["type"] = "checkout.session.expired"
    assert stripe_post(HttpClient(), event).status_code == 200
    booking.refresh_from_db()
    assert booking.status == "expired"
    assert client.get(f"/api/bookings/{booking.id}?as=client").json()["checkoutUrl"] is None
    assert len(HttpClient().get("/api/slots").json()["slots"]) == 1


def test_missing_webhook_secret(settings):
    settings.STRIPE_WEBHOOK_SECRET = ""
    assert HttpClient().post("/api/webhooks/stripe", b"{}", content_type="application/json").status_code == 500


def test_bookings_open_only_for_their_client(stripe_fake):
    slot = make_slot()
    _, booking = booked(stripe_fake, slot)
    stranger = HttpClient()
    assert stranger.get(f"/api/bookings/{booking.id}?as=client").status_code == 404
    assert stranger.get(f"/api/bookings/{booking.id}?as=consultant").status_code == 404
    assert stranger.get(f"/api/bookings/{booking.id}").status_code == 404
    assert send(stranger, "post", f"/api/bookings/{booking.id}/token?as=client").status_code == 404
    assert consultant().get(f"/api/bookings/{booking.id}?as=consultant").json()["clientName"] == "Ana"


def test_booked_slot_cannot_be_removed(stripe_fake):
    slot = make_slot()
    booked(stripe_fake, slot)
    client = consultant()
    [view] = client.get("/api/consultant/slots").json()["slots"]
    assert view["booking"]["status"] == "pending"
    assert client.delete(f"/api/consultant/slots/{slot.id}").status_code == 409


# ---- Closing rooms ----


def paid_booking(stripe_fake, start_minutes, minutes=15):
    slot = make_slot(minutes_from_now=start_minutes, minutes=minutes)
    client, booking = booked(stripe_fake, slot)
    stripe_post(HttpClient(), completed(booking, event_id=f"evt_{booking.id}"))
    booking.refresh_from_db()
    return client, booking


def test_cron_closes_ended_rooms(stripe_fake, rooms):
    _, ended = paid_booking(stripe_fake, 1)
    _, running = paid_booking(stripe_fake, 30)
    Booking.objects.filter(id=ended.id).update(start=timezone.now() - timedelta(minutes=20), end=timezone.now() - timedelta(minutes=1))
    res = HttpClient().get("/api/cron/close-rooms")
    assert res.json() == {"closed": 1}
    assert rooms.closed == [ended.room]
    assert Booking.objects.get(id=ended.id).closed
    assert not Booking.objects.get(id=running.id).closed
    # Once only.
    assert HttpClient().get("/api/cron/close-rooms").json() == {"closed": 0}


def test_cron_secret(settings, rooms):
    settings.CRON_SECRET = "cron-secret-0123456789"
    assert HttpClient().get("/api/cron/close-rooms").status_code == 401
    assert HttpClient().get("/api/cron/close-rooms", headers={"Authorization": "Bearer cron-secret-0123456789"}).json() == {"closed": 0}


def test_an_empty_room_counts_as_closed(stripe_fake, monkeypatch):
    fake = FakeRooms(fail=NotFoundError("no room", code="not_found"))
    monkeypatch.setattr(purpleume, "rest", lambda: SimpleNamespace(rooms=fake))
    _, booking = paid_booking(stripe_fake, 1)
    Booking.objects.filter(id=booking.id).update(end=timezone.now() - timedelta(minutes=1))
    call_command("close_rooms")
    assert Booking.objects.get(id=booking.id).closed


def test_a_network_error_is_tried_again(stripe_fake, monkeypatch):
    fake = FakeRooms(fail=OSError("network"))
    monkeypatch.setattr(purpleume, "rest", lambda: SimpleNamespace(rooms=fake))
    _, booking = paid_booking(stripe_fake, 1)
    Booking.objects.filter(id=booking.id).update(end=timezone.now() - timedelta(minutes=1))
    assert purpleume.close_ended_rooms() == 0
    assert not Booking.objects.get(id=booking.id).closed


def test_the_pages_close_rooms_too(stripe_fake, rooms):
    client, booking = paid_booking(stripe_fake, 1)
    Booking.objects.filter(id=booking.id).update(end=timezone.now() - timedelta(minutes=1))
    cache.clear()
    view = client.get(f"/api/bookings/{booking.id}?as=client").json()
    assert rooms.closed == [booking.room]
    assert send(client, "post", f"/api/bookings/{booking.id}/token?as=client").json() == {"error": "ended"}
    assert view["status"] == "paid"


def test_csrf_is_checked(stripe_fake):
    slot = make_slot()
    client = HttpClient(enforce_csrf_checks=True)
    assert send(client, "post", "/api/bookings", {"slotId": str(slot.id), "name": "Ana"}).status_code == 403
    # The webhook is exempt: Stripe signs it instead.
    assert HttpClient(enforce_csrf_checks=True).post("/api/webhooks/stripe", b"{}", content_type="application/json").status_code == 400
