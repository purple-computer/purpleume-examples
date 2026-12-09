"""The pages and the JSON views the page calls. Every POST carries Django's
CSRF token; the webhook alone is checked by its signature instead."""

import logging

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from purpleume import WebhookSignatureError, verify_webhook_request

from . import calls, matchmaker, visitors
from .models import Report
from .ratelimit import rate_limit

log = logging.getLogger(__name__)


@require_GET
def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


@require_GET
@ensure_csrf_cookie
def index(request):
    """The rules, and once they are accepted, the chat page."""
    template = "chat/chat.html" if visitors.of(request) else "chat/rules.html"
    return render(request, template)


@require_POST
def agree(request):
    """The rules form. Replace it with your own terms of use and age check."""
    if request.POST.get("adult") == "yes":
        visitors.start(request)
    return redirect("index")


def _visitor_or_403(request):
    visitor = visitors.of(request)
    return visitor, (None if visitor else JsonResponse({"error": "accept the rules first"}, status=403))


# purpleume:excerpt start
@never_cache
@require_POST
@rate_limit("match", 90, 60)
def match(request):
    """Pairs the visitor with someone, or keeps them waiting. The page calls
    it about once a second while it waits. The answer to a match carries a
    token for the new room: the browser never picks the room or the identity."""
    visitor, refused = _visitor_or_403(request)
    if refused:
        return refused
    result = matchmaker.match(visitor, visitors.ip(request))
    if result.status == "banned":
        return JsonResponse({"status": "banned"}, status=403)
    if result.status == "waiting":
        return JsonResponse({"status": "waiting"})
    # AccessToken.mint: this room only, camera and microphone, the message
    # grant for the text chat, and moderation on for this participant.
    return JsonResponse({"status": "matched", "token": calls.mint(result.room, visitor)})


@never_cache
@require_POST
@rate_limit("token", 30, 60)
def token(request):
    """A new token for the room of the visitor's current match. The SDK asks
    for it (getToken) when it reconnects after the first token's 10 minutes."""
    visitor, refused = _visitor_or_403(request)
    if refused:
        return refused
    call = matchmaker.current_call(visitor)
    if call is None:
        return JsonResponse({"error": "no match"}, status=404)
    return JsonResponse({"token": calls.mint(call.room, visitor)})
# purpleume:excerpt end


@require_POST
def leave(request):
    """Out of the queue and out of the current match, before looking for the
    next person or stopping. The page also sends it with sendBeacon on pagehide."""
    if visitor := visitors.of(request):
        matchmaker.leave(visitor)
    return HttpResponse(status=204)


@require_POST
@rate_limit("report", 5, 600)
def report(request):
    """The visitor reports the person they are talking to. The server knows
    who that is from the match, so the browser sends nothing: it cannot
    report someone it was not paired with."""
    visitor, refused = _visitor_or_403(request)
    if refused:
        return refused
    call = matchmaker.current_call(visitor)
    if call is None:
        return JsonResponse({"error": "no match"}, status=404)
    calls.remove_and_ban(call.room, call.peer, call.peer_ip, reason="reported")
    Report.objects.create(room=call.room, reporter=visitor, reported=call.peer)
    log.info("report room=%s reporter=%s reported=%s", call.room, visitor, call.peer)
    return HttpResponse(status=204)


@csrf_exempt  # purpleUMe sends no CSRF token; the signature decides what is trusted
@require_POST
def purpleume_webhook(request):
    """Events from purpleUMe. Optional: without it flagged video is still
    blurred or blocked by purpleUMe, and people can still report each other."""
    secret = settings.PURPLEUME_WEBHOOK_SECRET
    if not secret:
        log.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).")
        return HttpResponse(status=500)
    try:
        # request.body is the bytes exactly as sent: the signature covers them.
        event = verify_webhook_request(request.body, request.headers, secret)
    except WebhookSignatureError as err:
        log.warning("rejected a webhook delivery: %s", err.reason)
        return HttpResponse(status=400)

    # A delivery can arrive twice. Removing and banning twice does no harm, so
    # this view does not keep track of event.id.
    if event.type == "moderation.flagged":
        room, identity = event.data.room.name, event.data.participant.identity
        if room and identity:
            # This example's rule: whoever is flagged leaves the call and is
            # kept out of matching for a day. Change it to suit your service.
            call = matchmaker.current_call(identity)
            calls.remove_and_ban(room, identity, call.ip if call else "", reason="moderation")
            log.info("%s room=%s identity=%s category=%s action=%s", event.type, room, identity, event.data.category, event.data.action)
    elif event.type in ("moderation.paused", "moderation.resumed"):
        # The account's moderation stopped (the Free plan's monthly limit, or a
        # sign-up under review) or runs again. Meanwhile video is not checked.
        log.info("%s %s", event.type, event.raw.get("data"))
    # Other event types (and types added later) are accepted and ignored.
    return HttpResponse(status=204)
