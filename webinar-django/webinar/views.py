"""The pages and the JSON views the page calls. Every POST carries Django's
CSRF token; the webhook alone is checked by its signature instead."""

import json
import logging
import re

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_http_methods, require_POST
from purpleume import NotFoundError, WebhookSignatureError, verify_webhook_request

from . import calls, roles
from .attendance import summarize
from .models import AttendanceEntry, StageQuestion, Vote, WebhookEvent

log = logging.getLogger(__name__)

MAX_QUESTION = 300
QUESTION_KEY = re.compile(r"attendee-[\w-]{1,20}:[\w-]{1,40}")


@require_GET
def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


@require_GET
@ensure_csrf_cookie
def index(request):
    """The join form, and once joined, the webinar page."""
    person = roles.person_of(request)
    if person is None:
        return render(request, "webinar/join.html")
    return render(request, "webinar/webinar.html", {"person": person})


@require_POST
def join(request):
    """An attendee joins with a name. Presenters sign in at /accounts/login/ instead."""
    name = request.POST.get("name", "").strip()
    if not name:
        return render(request, "webinar/join.html", {"error": "Enter your name."}, status=400)
    roles.join_as_attendee(request, name)
    return redirect("index")


def _person_or_401(request):
    person = roles.person_of(request)
    return person, (None if person else JsonResponse({"error": "join first"}, status=401))


def _json_body(request) -> dict:
    try:
        body = json.loads(request.body)
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def _send_to_room(topic: str, payload: dict) -> None:
    """A message from the server: it arrives without `from`, which is how
    pages tell it from a message an attendee could have sent."""
    try:
        calls.client().rooms.send_message(settings.WEBINAR_ROOM, json.dumps(payload), topic=topic)
    except NotFoundError:
        pass  # the room is not open; pages that join later read GET /api/stage/


@never_cache
@require_POST
def token(request):
    """A token for the webinar room, by role. The SDK calls it again
    (getToken) when it reconnects."""
    person, refused = _person_or_401(request)
    if refused:
        return refused
    return JsonResponse({"token": calls.mint(person), "role": person.role, "identity": person.identity})


# purpleume:excerpt start
@never_cache
@require_http_methods(["GET", "POST"])
def stage(request):
    """GET: the questions on stage, for a page that joins late.
    POST {"key", "text", "asker"}: a presenter approves a question. It is
    saved first, then sent to everyone in the room on the topic "stage"."""
    person, refused = _person_or_401(request)
    if refused:
        return refused
    if request.method == "GET":
        questions = StageQuestion.objects.filter(room=settings.WEBINAR_ROOM).prefetch_related("votes")
        return JsonResponse({"questions": [q.as_message() for q in questions]})
    if not person.presenter:
        return JsonResponse({"error": "only presenters approve questions"}, status=403)

    body = _json_body(request)
    key = body.get("key") if isinstance(body.get("key"), str) and QUESTION_KEY.fullmatch(body["key"]) else None
    text = str(body.get("text", "")).strip()[:MAX_QUESTION]
    asker = str(body.get("asker", "")).strip()[:40]
    if not key or not text:
        return JsonResponse({"error": 'send {"key", "text", "asker"}'}, status=400)
    question, created = StageQuestion.objects.get_or_create(
        room=settings.WEBINAR_ROOM, key=key, defaults={"text": text, "asker": asker, "approved_by": person.identity}
    )
    if created:
        _send_to_room("stage", question.as_message())
    return JsonResponse({"question": question.as_message(), "sent": created})
# purpleume:excerpt end


@never_cache
@require_POST
def vote(request):
    """POST {"key"}: one upvote per identity for a question on stage. The new
    count goes to everyone on the topic "votes"."""
    person, refused = _person_or_401(request)
    if refused:
        return refused
    question = StageQuestion.objects.filter(room=settings.WEBINAR_ROOM, key=str(_json_body(request).get("key", ""))).first()
    if question is None:
        return JsonResponse({"error": "no such question on stage"}, status=404)
    try:
        with transaction.atomic():
            Vote.objects.create(question=question, identity=person.identity)
    except IntegrityError:
        return JsonResponse({"error": "you voted for this question already"}, status=409)
    votes = question.votes.count()
    _send_to_room("votes", {"key": question.key, "votes": votes})
    return JsonResponse({"key": question.key, "votes": votes})


@require_GET
def attendance(request):
    """Who came and for how long, from the webhook. Presenters only."""
    person = roles.person_of(request)
    if person is None or not person.presenter:
        return redirect("login")
    entries = AttendanceEntry.objects.filter(room=settings.WEBINAR_ROOM)
    return render(request, "webinar/attendance.html", {"attendees": summarize(entries), "room": settings.WEBINAR_ROOM})


@csrf_exempt  # purpleUMe sends no CSRF token; the signature decides what is trusted
@require_POST
def purpleume_webhook(request):
    """participant.joined and participant.left, for the attendance report."""
    secret = settings.PURPLEUME_WEBHOOK_SECRET
    if not secret:
        log.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).")
        return JsonResponse({"error": "webhooks are not set up"}, status=500)
    try:
        # request.body is the bytes exactly as sent: the signature covers them.
        event = verify_webhook_request(request.body, request.headers, secret)
    except WebhookSignatureError as err:
        log.warning("rejected a webhook delivery: %s", err.reason)
        return JsonResponse({"received": False}, status=400)

    with transaction.atomic():
        # Deliveries can repeat: the unique event id makes the second one a no-op.
        _, first = WebhookEvent.objects.get_or_create(event_id=event.id, defaults={"type": event.type})
        if first and event.type in ("participant.joined", "participant.left") and event.data.room.name == settings.WEBINAR_ROOM:
            AttendanceEntry.objects.create(
                room=event.data.room.name,
                identity=event.data.participant.identity,
                name=event.data.participant.name or "",
                kind=AttendanceEntry.Kind.JOINED if event.type == "participant.joined" else AttendanceEntry.Kind.LEFT,
                at=event.created_at,
            )
    # Other rooms and event types, and types added later, are accepted and ignored.
    return JsonResponse({"received": True})
