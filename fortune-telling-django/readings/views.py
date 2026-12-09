import functools
import json
import logging

from django.conf import settings
from django.contrib.auth import get_user_model, login, logout
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ImproperlyConfigured
from django.db.models import Count, Sum
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from purpleume import WebhookSignatureError, verify_webhook_request

from . import service
from .limits import limited
from .models import Reader, Reading, Wallet
from .purpleume import mint

log = logging.getLogger("readings")


def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


def api(view):
    """JSON views: 401 instead of a redirect when signed out, and a 500 that says what to set."""

    @functools.wraps(view)
    @never_cache
    def wrapper(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return JsonResponse({"error": "not signed in"}, status=401)
        try:
            return view(request, *args, **kwargs)
        except ImproperlyConfigured as e:
            log.error("%s", e)
            return JsonResponse({"error": str(e)}, status=500)

    return wrapper


def reader_of(user) -> Reader | None:
    return Reader.objects.filter(user=user).first()


def my_reading(request, reading_id) -> tuple[Reading, str]:
    """The reading and the signed-in user's part in it: client or reader. 404 for anyone else."""
    reading = Reading.objects.select_related("reader__user", "client").filter(pk=reading_id).first()
    role = reading.role_of(request.user) if reading else None
    if role is None:
        raise Http404
    return reading, role


def balance_of(user) -> int:
    wallet = Wallet.objects.filter(user=user).first()
    return wallet.balance_cents if wallet else 0


# --- pages -----------------------------------------------------------------


@ensure_csrf_cookie
def home(request):
    if not request.user.is_authenticated:
        users = get_user_model().objects.filter(is_staff=False).select_related("reader").order_by("first_name")
        return render(request, "readings/signin.html", {"users": users})
    reader = reader_of(request.user)
    if reader is not None:
        today = timezone.now().replace(hour=0, minute=0, second=0, microsecond=0)
        done = reader.readings.filter(settled_at__gte=today)
        return render(
            request,
            "readings/reader.html",
            {
                "reader": reader,
                "open": reader.readings.filter(ended_at__isnull=True).select_related("client"),
                "today": done.select_related("client"),
                "totals": done.aggregate(n=Count("id"), minutes=Sum("charged_minutes"), cents=Sum("charged_cents")),
            },
        )
    return render(
        request,
        "readings/directory.html",
        {
            "readers": Reader.objects.select_related("user").order_by("user__first_name"),
            "busy": set(Reading.objects.filter(ended_at__isnull=True).values_list("reader_id", flat=True)),
            "balance": balance_of(request.user),
            "mine": request.user.readings.select_related("reader__user")[:5],
        },
    )


@require_POST
def sign_in(request):
    # A stand-in for your sign-in: pick one of the demo users, no password.
    # In your application, use django.contrib.auth's LoginView or your SSO.
    user = get_user_model().objects.filter(pk=request.POST.get("user"), is_staff=False).first()
    if user is not None:
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return redirect("home")


@require_POST
def sign_out(request):
    logout(request)
    return redirect("home")


@ensure_csrf_cookie
@login_required
def reading_page(request, reading_id):
    reading, role = my_reading(request, reading_id)
    peer = reading.reader.name if role == "client" else reading.client.get_full_name() or reading.client.get_username()
    return render(request, "readings/reading.html", {"reading": reading, "role": role, "peer": peer})


# --- the API the pages use -------------------------------------------------


@require_POST
@api
def start_reading(request):
    """POST /api/readings/ {"reader": <reader id>}: a reading for as long as the balance covers."""
    if slow := limited(request, "start", 5, 60):
        return slow
    body = json.loads(request.body or b"{}")
    reader = Reader.objects.filter(pk=body.get("reader")).first() if isinstance(body.get("reader"), int) else None
    if reader is None:
        return JsonResponse({"error": "no such reader"}, status=404)
    try:
        reading = service.start(request.user, reader)
    except service.Refused as e:
        return JsonResponse({"error": e.code}, status=409)
    return JsonResponse({"id": str(reading.id), "url": f"/readings/{reading.id}/"}, status=201)


@require_POST
@api
def availability(request):
    """The reader's page posts {"available": true} every 10 seconds while the box is ticked."""
    reader = reader_of(request.user)
    if reader is None:
        return JsonResponse({"error": "only readers"}, status=403)
    service.reader_heartbeat(reader, bool(json.loads(request.body or b"{}").get("available")))
    return HttpResponse(status=204)


@require_GET
@api
def reading_status(request, reading_id):
    """GET /api/readings/<id>/: what the page shows. Both pages ask every two seconds."""
    if slow := limited(request, "status", 120, 60):
        return slow
    service.maybe_sweep()
    reading, role = my_reading(request, reading_id)
    now = timezone.now().timestamp()
    cut = reading.ended_at.timestamp() if reading.ended_at else now
    together = service.seconds_together(reading, service.presences_of(reading), cut)
    return JsonResponse(
        {
            "state": "settled" if reading.settled_at else "ended" if reading.ended_at else "open",
            "endReason": reading.end_reason or None,
            "role": role,
            "rateCents": reading.rate_cents,
            "currency": settings.CURRENCY,
            "maxMinutes": reading.max_minutes,
            # From the webhooks: the page's clock is only a display.
            "secondsTogether": together,
            "secondsLeft": max(0, reading.max_minutes * 60 - together),
            "chargedMinutes": reading.charged_minutes,
            "chargedCents": reading.charged_cents,
            "balanceCents": balance_of(request.user) if role == "client" else None,
        }
    )


# purpleume:excerpt start
@require_POST
@api
def reading_token(request, reading_id):
    """POST /api/readings/<id>/token/: a token for the reading's room.

    Only the client and the reader of an open reading get one. The room name
    comes from the Reading row and the identity from the signed-in user, so
    the browser chooses neither. The SDK posts here again (getToken) when it
    reconnects; once the reading has ended, it gets no new token.
    """
    if slow := limited(request, "token", 30, 60):
        return slow
    reading, role = my_reading(request, reading_id)
    if reading.ended_at is not None:
        return JsonResponse({"error": "the reading has ended"}, status=409)
    return JsonResponse({"token": mint(reading.room, request.user), "role": role})


@require_POST
@api
def end_reading(request, reading_id):
    """Either side ends the reading. The room is closed, then the minutes are charged."""
    reading, role = my_reading(request, reading_id)
    service.end(reading, Reading.End.BY_CLIENT if role == "client" else Reading.End.BY_READER)
    service.check(reading)
    return HttpResponse(status=204)
# purpleume:excerpt end


# --- webhook ---------------------------------------------------------------


@csrf_exempt  # purpleUMe has no CSRF token; the signature decides what is trusted
@require_POST
def purpleume_webhook(request):
    """participant.joined and participant.left: who was in a reading's room, and when."""
    secret = settings.PURPLEUME_WEBHOOK_SECRET
    if not secret:
        log.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).")
        return HttpResponse(status=500)
    try:
        # request.body is the bytes exactly as sent: the signature covers them.
        event = verify_webhook_request(request.body, request.headers, secret)
    except WebhookSignatureError as e:
        log.warning("Rejected a delivery: %s", e.reason)
        return HttpResponse(status=400)
    reading = service.record(event)
    if reading is not None:
        try:
            # A reading may be over now (the balance is used up, or everyone left).
            service.check(reading)
        except Exception:
            log.exception("check after webhook failed for reading=%s", reading.pk)
    elif event.type in ("moderation.paused", "moderation.resumed"):
        log.info("%s reason=%s", event.type, getattr(event.data, "reason", None))
    # Other event types (and types added later) are accepted and ignored.
    return HttpResponse(status=204)
