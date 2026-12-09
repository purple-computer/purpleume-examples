import hashlib
import hmac
import re
import time
import uuid
from datetime import datetime, timedelta

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from . import checkout, purpleume
from .models import Booking, Slot, add_slot, delete_slot, hold, release
from .rules import HOLD, JOIN_EARLY, slot_error, token_decision
from .web import api, body, clean_name, client_ip, error, hit, passcode_matches

CLIENT_RE = re.compile(r"^c-[0-9a-f-]{36}$")
CONSULTANT_SECONDS = 12 * 3600


def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


def ms(value: datetime) -> int:
    """Times go to the pages as milliseconds since 1970, UTC."""
    return int(value.timestamp() * 1000)


def slow(request, kind: str, limit: int, window: int, who: str | None = None):
    """A 429 over `limit` per client id, when there is one, or four times that per address."""
    if who and not hit(f"{kind}:id:{who}", limit, window):
        return error("too many requests, slow down", 429)
    if not hit(f"{kind}:ip:{client_ip(request)}", limit * 4, window):
        return error("too many requests, slow down", 429)
    return None


# ---- Pages ----


@ensure_csrf_cookie
def home(request):
    return render(request, "consultations/home.html")


@ensure_csrf_cookie
def consultant_page(request):
    return render(request, "consultations/consultant.html")


@ensure_csrf_cookie
def client_booking_page(request, booking_id):
    # Stripe sends the client here after the payment, but arriving here
    # confirms nothing: the booking becomes paid only when Stripe's webhook says so.
    return render(request, "consultations/booking.html", {"booking_id": booking_id, "role": "client"})


@ensure_csrf_cookie
def consultant_booking_page(request, booking_id):
    return render(request, "consultations/booking.html", {"booking_id": booking_id, "role": "consultant"})


# ---- The consultant: a mock sign-in with one passcode ----


def _consultant_key() -> str:
    """Changes with the passcode, so changing the passcode signs everyone out."""
    return hmac.new(settings.CONSULTANT_PASSCODE.encode(), b"consultant session", hashlib.sha256).hexdigest()


def is_consultant(request) -> bool:
    data = request.session.get("consultant")
    if not isinstance(data, dict) or data.get("until", 0) < time.time() or len(settings.CONSULTANT_PASSCODE) < 12:
        return False
    return hmac.compare_digest(str(data.get("key", "")), _consultant_key())


@api
@require_http_methods(["GET", "POST", "DELETE"])
def consultant_session(request):
    """GET: whether the consultant is signed in. POST {"passcode"}: signs in. DELETE: signs out."""
    if request.method == "GET":
        if len(settings.CONSULTANT_PASSCODE) < 12:
            passcode_matches("", settings.CONSULTANT_PASSCODE, "CONSULTANT_PASSCODE", 12)  # raises the ConfigError
        return JsonResponse({"signedIn": is_consultant(request)})
    if request.method == "DELETE":
        request.session.pop("consultant", None)
        return HttpResponse(status=204)
    # Few tries per address, so the passcode cannot be guessed by trying.
    if not hit(f"sign-in:{client_ip(request)}", 10, 600):
        return error("too many requests, slow down", 429)
    if not passcode_matches(body(request).get("passcode"), settings.CONSULTANT_PASSCODE, "CONSULTANT_PASSCODE", 12):
        return error("wrong passcode", 401)
    request.session.cycle_key()
    request.session["consultant"] = {"until": time.time() + CONSULTANT_SECONDS, "key": _consultant_key()}
    return JsonResponse({"signedIn": True})


def slot_view(slot: Slot, now, with_booking: bool) -> dict:
    view = {"id": str(slot.id), "start": ms(slot.start), "end": ms(slot.end), "price": slot.price, "currency": settings.CURRENCY}
    if with_booking:
        b = slot.holder if slot.held(now) else None
        view["booking"] = {"id": str(b.id), "status": b.status, "clientName": b.client_name} if b else None
    return view


@api
@require_http_methods(["GET", "POST"])
def consultant_slots(request):
    """GET: every slot that has not ended, with its booking. POST {"start": "<ISO 8601>",
    "minutes": 30, "price": 3000}: publishes a slot. The price is in cents."""
    if not is_consultant(request):
        return error("sign in first", 401)
    if too_many := slow(request, "consultant", 120, 60):
        return too_many
    now = timezone.now()
    if request.method == "GET":
        purpleume.close_ended_rooms_now_and_then()
        slots = Slot.objects.select_related("holder").filter(end__gt=now)
        return JsonResponse({"slots": [slot_view(s, now, True) for s in slots]})
    data = body(request)
    start = parse_datetime(data["start"]) if isinstance(data.get("start"), str) else None
    if start is not None and timezone.is_naive(start):
        start = None  # the page sends UTC with its zone
    minutes, price = data.get("minutes"), data.get("price")
    if problem := slot_error(start, minutes, price, now):
        return error(problem, 400)
    slot = add_slot(start, start + timedelta(minutes=minutes), price)
    if slot is None:
        return error("This slot overlaps another one.", 409)
    return JsonResponse({"id": str(slot.id)}, status=201)


@api
@require_http_methods(["DELETE"])
def consultant_slot(request, slot_id):
    """DELETE: removes a slot that nobody has booked."""
    if not is_consultant(request):
        return error("sign in first", 401)
    result = delete_slot(slot_id, timezone.now())
    if result == "missing":
        return error("no such slot", 404)
    if result == "booked":
        return error("This slot is booked.", 409)
    return HttpResponse(status=204)


# ---- Clients: anonymous, a random id in Django's session ----


def client_id(request, create=False) -> str | None:
    """The client's id, made when they first book. Their bookings open only in
    the browser that holds the session."""
    cid = request.session.get("client")
    if isinstance(cid, str) and CLIENT_RE.match(cid):
        return cid
    if not create:
        return None
    cid = f"c-{uuid.uuid4()}"
    request.session["client"] = cid
    return cid


@api
@require_GET
def slots(request):
    """GET: the slots a client can book."""
    if too_many := slow(request, "slots", 60, 60):
        return too_many
    purpleume.close_ended_rooms_now_and_then()
    now = timezone.now()
    free = [s for s in Slot.objects.select_related("holder").filter(start__gt=now) if not s.held(now)]
    return JsonResponse({"slots": [slot_view(s, now, False) for s in free]})


@api
@require_POST
def book(request):
    """POST {"slotId", "name"}: holds the slot for the client and answers with
    the address of a Stripe Checkout page. The booking stays pending until
    Stripe's webhook says it was paid."""
    cid = client_id(request, create=True)
    if too_many := slow(request, "book", 10, 600, cid):
        return too_many
    purpleume.close_ended_rooms_now_and_then()
    data = body(request)
    name = clean_name(data.get("name"), 60)
    if not name:
        return error("Enter your name.", 400)
    checkout.client()  # a missing key is reported before the slot is held
    slot_id = data.get("slotId")
    try:
        uuid.UUID(str(slot_id))
    except ValueError:
        return error("This slot is not available.", 404)

    now = timezone.now()
    result, booking = hold(slot_id, now, client_id=cid, client_name=name, hold_until=now + HOLD)
    if result == "missing":
        return error("This slot is not available.", 404)
    if result == "taken":
        return error("Someone else has just booked this slot.", 409)
    try:
        session_id, url = checkout.create_checkout(booking, request.build_absolute_uri("/").rstrip("/"), now)
    except Exception:
        release(booking.id, "")
        raise
    Booking.objects.filter(id=booking.id).update(checkout_session_id=session_id, checkout_url=url)
    return JsonResponse({"bookingId": str(booking.id), "checkoutUrl": url}, status=201)


def booking_for(request, booking_id) -> tuple[Booking, str] | None:
    """The booking, when the request may see it in this role: the consultant
    sees every booking, a client only their own."""
    role = request.GET.get("as")
    if role == "consultant":
        if not is_consultant(request):
            return None
    elif role != "client":
        return None
    booking = Booking.objects.filter(id=booking_id).first()
    if booking is None:
        return None
    if role == "client" and booking.client_id != client_id(request):
        return None
    return booking, role


@api
@require_GET
def booking_status(request, booking_id):
    """GET ?as=client|consultant: the booking's status. The pages ask every few
    seconds: the client's page to see the payment arrive from the webhook,
    both pages to know when the consultation can start and when it is over."""
    if too_many := slow(request, "status", 120, 60):
        return too_many
    purpleume.close_ended_rooms_now_and_then()
    found = booking_for(request, booking_id)
    if found is None:
        return error("no such booking", 404)
    b, role = found
    now = timezone.now()
    return JsonResponse(
        {
            "id": str(b.id),
            "status": b.status,
            "start": ms(b.start),
            "end": ms(b.end),
            "joinFrom": ms(b.start - JOIN_EARLY),
            "clientName": b.client_name,
            # For a client whose payment is not finished: back to Stripe Checkout.
            "checkoutUrl": (b.checkout_url or None) if role == "client" and b.status == "pending" and b.hold_until > now else None,
            # The server's clock, so that the page can count down correctly.
            "now": ms(now),
        }
    )


@api
@require_POST
def booking_token(request, booking_id):
    """POST ?as=client|consultant: a token for the booking's room. Only for a
    paid booking, only from a few minutes before the start until the end, and
    never valid past the end. The page also asks again (getToken) when it has
    to reconnect."""
    if too_many := slow(request, "token", 30, 60):
        return too_many
    purpleume.close_ended_rooms_now_and_then()
    found = booking_for(request, booking_id)
    if found is None:
        return error("no such booking", 404)
    b, role = found
    decision = token_decision(b.status, b.start, b.end, timezone.now())
    if not decision.ok:
        return error(decision.error, decision.status)
    return JsonResponse({"token": purpleume.mint(b, role, decision.ttl)})


# ---- Called by machines ----


@csrf_exempt
@api
@require_POST
def stripe_webhook(request):
    """Events from Stripe. This is the only place where a booking becomes paid."""
    if not settings.STRIPE_WEBHOOK_SECRET:
        return error("Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).", 500)
    # The signature covers the exact bytes, so request.body, never parsed JSON.
    status, _ = checkout.handle_webhook(request.body, request.headers.get("Stripe-Signature", ""), settings.STRIPE_WEBHOOK_SECRET, timezone.now())
    return JsonResponse({"received": status == 200}, status=status)


@api
@require_GET
def cron_close_rooms(request):
    """GET: closes the rooms of consultations that have ended. Any scheduler
    can call it. With CRON_SECRET set, it must send "Authorization: Bearer
    <CRON_SECRET>". Without it anyone may call it: it only closes rooms whose
    time is over."""
    if settings.CRON_SECRET:
        given = request.headers.get("Authorization", "")
        if not hmac.compare_digest(given.encode(), f"Bearer {settings.CRON_SECRET}".encode()):
            return error("unauthorized", 401)
    elif too_many := slow(request, "cron", 10, 60):
        return too_many
    return JsonResponse({"closed": purpleume.close_ended_rooms()})

