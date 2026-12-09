import functools
import json
import logging

from django.conf import settings
from django.contrib.auth import get_user_model, login, logout
from django.core.exceptions import ImproperlyConfigured
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from purpleume import WebhookSignatureError, verify_webhook_request

from . import phone
from .limits import limited
from .models import Call, Match, ProcessedEvent, Report
from .purpleume import close_room, mint, remove_with_ban

log = logging.getLogger("calls")

#: How long the two cannot call each other after a report. Your app may unmatch them for good.
BLOCK_DAYS = 30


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


def call_view(call: Call | None, me) -> dict | None:
    """What the page needs to know about a call, from one user's side."""
    if call is None:
        return None
    peer = call.peer_of(me)
    if peer is None:
        return None
    return {
        "id": call.id,
        "state": call.state,
        "reason": call.reason or None,
        "direction": "outgoing" if call.caller_id == me.pk else "incoming",
        "peer": {"id": peer.pk, "name": peer.get_full_name() or peer.get_username()},
        "endedByMe": call.ended_by_id == me.pk,
    }


def my_call(request, call_id: str) -> Call | None:
    """The call, if the signed-in user is one of its two people."""
    call = phone.get_open(call_id)
    return call if call is not None and call.peer_of(request.user) is not None else None


# --- pages -----------------------------------------------------------------


@ensure_csrf_cookie
def home(request):
    if not request.user.is_authenticated:
        users = get_user_model().objects.filter(is_staff=False).order_by("first_name")
        return render(request, "calls/signin.html", {"users": users})
    matches = Match.matches_of(request.user)
    return render(request, "calls/phone.html", {"matches": matches})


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


# --- calls -----------------------------------------------------------------


@require_GET
@api
def current_call(request):
    """GET /api/call/: the latest call. The page asks once a second; that is how a call rings."""
    if slow := limited(request, "poll", 150, 60):
        return slow
    return JsonResponse({"call": call_view(phone.poll(request.user), request.user)})


@require_POST
@api
def start_call(request):
    """POST /api/calls/ {"to": <user id>}: calls a match. The server makes the room."""
    if slow := limited(request, "call", 10, 60):
        return slow
    body = json.loads(request.body or b"{}")
    to = get_user_model().objects.filter(pk=body.get("to")).first() if isinstance(body.get("to"), int) else None
    # Your matching decides who may call whom.
    if to is None or not Match.exists_between(request.user, to):
        return JsonResponse({"error": "you can only call your matches"}, status=403)
    call, problem = phone.start(request.user, to)
    if call is None:
        return JsonResponse({"error": problem}, status=409)
    return JsonResponse({"call": call_view(call, request.user)})


@require_POST
@api
def accept_call(request, call_id):
    """Only the person called can answer, and only while it rings."""
    call = phone.accept(call_id, request.user)
    if call is None:
        return JsonResponse({"error": "the call is no longer ringing"}, status=409)
    return JsonResponse({"call": call_view(call, request.user)})


@require_POST
@api
def end_call(request, call_id):
    """Cancel, decline or hang up. The other side learns it from GET /api/call/ or from the room."""
    call = my_call(request, call_id)
    if call is None:
        return JsonResponse({"error": "no such call"}, status=404)
    return JsonResponse({"call": call_view(phone.hang_up(call, request.user), request.user)})


# purpleume:excerpt start
@require_POST
@api
def call_token(request, call_id):
    """POST /api/calls/<id>/token/: a token for the room of an answered call.

    Only the two people in the call get one; the room name is the call's id and
    the identity is the signed-in user, so the browser chooses neither. The SDK
    posts here again (getToken) when it reconnects.
    """
    if slow := limited(request, "token", 30, 60):
        return slow
    call = my_call(request, call_id)
    if call is None:
        return JsonResponse({"error": "no such call"}, status=404)
    if call.state != Call.State.ACTIVE:
        return JsonResponse({"error": f"the call is {call.state}"}, status=409)
    return JsonResponse({"token": mint(call.id, request.user)})


@require_POST
@api
def report(request, call_id):
    """The user reports the person they are (or just were) in a call with."""
    if slow := limited(request, "report", 5, 600):
        return slow
    call = my_call(request, call_id)
    if call is None:
        return JsonResponse({"error": "no such call"}, status=404)
    peer = call.peer_of(request.user)
    # First the block and the report, so they hold even if purpleUMe cannot be reached.
    phone.block(request.user, peer, BLOCK_DAYS)
    Report.objects.create(call=call, reporter=request.user, reported=peer)
    try:
        remove_with_ban(call.id, f"user-{peer.pk}")
    finally:
        # After the removal, so their page hears "removed" from the room first.
        phone.end(call, Call.Reason.REPORTED, request.user)
    log.info("report call=%s reporter=%s reported=%s", call.id, request.user.pk, peer.pk)
    return HttpResponse(status=204)
# purpleume:excerpt end


# --- webhook ---------------------------------------------------------------


@csrf_exempt  # purpleUMe has no CSRF token; the signature decides what is trusted
@require_POST
def purpleume_webhook(request):
    """Optional: without it, flagged video is still blurred or hidden, and people can still report."""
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

    try:
        # The event id and the work in one transaction: a delivery that arrives
        # twice is handled once, and a failure leaves the id free for the retry.
        with transaction.atomic():
            ProcessedEvent.objects.create(id=event.id, type=event.type)
            handle_event(event)
    except IntegrityError:
        pass  # handled before
    return HttpResponse(status=204)


def handle_event(event) -> None:
    if event.type == "moderation.flagged":
        room, identity = event.data.room.name, event.data.participant.identity
        call = Call.objects.filter(pk=room).first() if room else None
        if call is not None and identity:
            # This example's rule: flagged video ends the call. The flagged
            # person is removed and kept out; then the room is closed for the
            # other person. Change it to suit your service.
            remove_with_ban(call.id, identity)
            close_room(call.id)
            phone.end(call, Call.Reason.MODERATION)
            log.info("flagged call=%s identity=%s category=%s", call.id, identity, event.data.category)
    elif event.type in ("moderation.paused", "moderation.resumed"):
        # The account's moderation stopped (the Free plan's monthly limit, or a
        # sign-up under review) or runs again: see "Before you go live".
        log.info("%s room=%s reason=%s", event.type, event.data.room.name if event.data.room else None, event.data.reason)
    # Other event types (and types added later) are accepted and ignored.
