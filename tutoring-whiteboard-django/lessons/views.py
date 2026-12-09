"""The pages and the token view. Every POST carries Django's CSRF token."""

import json
import logging
import time
import unicodedata
import uuid

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core.cache import cache
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from purpleume import AccessToken, Grants

from . import links
from .models import Lesson

log = logging.getLogger(__name__)

# Written out: a token without grants allows everything. Both sides draw on
# the board, so both may send messages.
GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=True)
# Seconds to join; people already in the lesson stay connected after that.
TOKEN_TTL = 600
# Token requests per IP address per minute.
LIMIT = 30


@require_GET
def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


@login_required
def home(request):
    """The tutor's page: Open a lesson, and their lessons that are still open."""
    if request.method == "POST":
        lesson = Lesson.objects.create(tutor=request.user)
        return redirect("lesson", room=lesson.room)
    lessons = request.user.lessons.filter(expires_at__gt=timezone.now()).order_by("-created_at")
    return render(request, "lessons/home.html", {"lessons": lessons})


@login_required
@ensure_csrf_cookie
def lesson_page(request, room):
    """The tutor joins here, and copies the student link from the page."""
    lesson = get_object_or_404(Lesson, room=room, tutor=request.user, expires_at__gt=timezone.now())
    student_url = request.build_absolute_uri(reverse("join", args=[links.student_link(lesson.room)]))
    return render(request, "lessons/lesson.html", {"lesson": lesson, "role": "tutor", "link": "", "student_url": student_url})


@require_GET
@ensure_csrf_cookie
def join_page(request, link):
    """The student's page, opened from the link the tutor sent."""
    room = links.room_of(link)
    lesson = Lesson.objects.filter(room=room, expires_at__gt=timezone.now()).first() if room else None
    if lesson is None:
        return render(request, "lessons/expired.html", status=403)
    return render(request, "lessons/lesson.html", {"lesson": lesson, "role": "student", "link": link, "student_url": ""})


def _client_ip(request) -> str:
    address = request.META.get("REMOTE_ADDR", "")
    if settings.TRUST_PROXY:
        address = request.META.get("HTTP_X_FORWARDED_FOR", "").split(",")[0].strip() or address
    return address


def _allow(ip: str) -> bool:
    """At most LIMIT requests per IP address per minute, counted in Django's cache."""
    bucket = f"token:{ip}:{int(time.time()) // 60}"
    cache.add(bucket, 0, 60)
    try:
        return cache.incr(bucket) <= LIMIT
    except ValueError:
        return True


def clean_name(value) -> str | None:
    """A display name of 1 to 40 characters without control characters, or None."""
    name = value.strip() if isinstance(value, str) else ""
    if not name or len(name) > 40 or any(unicodedata.category(c) == "Cc" for c in name):
        return None
    return name


def _seat(request, room: str, role: str) -> str:
    """The identity this browser joined the room with, or a new one. The
    session keeps it, so the SDK's getToken brings back the same participant
    when it reconnects, and a reload does not leave a second one behind."""
    seats = request.session.get("seats", {})
    key = f"{room}:{role}"
    if key not in seats:
        seats[key] = f"{role}-{uuid.uuid4()}"
        request.session["seats"] = seats
    return seats[key]


@never_cache
@require_POST
def token(request, room):
    """A connection token for the lesson's room. The tutor is the signed-in
    user who opened the lesson; the student brings the signed link."""
    if not _allow(_client_ip(request)):
        return JsonResponse({"error": "too many requests, slow down"}, status=429)
    if not settings.PURPLEUME_API_SECRET:
        return JsonResponse({"error": "Set PURPLEUME_API_SECRET on the server"}, status=500)
    try:
        body = json.loads(request.body or b"{}")
    except ValueError:
        body = None
    if not isinstance(body, dict):
        return JsonResponse({"error": "send a JSON object"}, status=400)

    lesson = Lesson.objects.filter(room=room, expires_at__gt=timezone.now()).first()
    if lesson is None:
        return JsonResponse({"error": "no such lesson, or it has ended"}, status=404)
    # The role comes from the server, never from the page: the lesson's tutor,
    # or someone holding a student link for this very room.
    if request.user.is_authenticated and lesson.tutor_id == request.user.pk and not body.get("link"):
        role, name = "tutor", request.user.get_full_name() or request.user.get_username()
    elif links.room_of(body.get("link")) == lesson.room:
        role, name = "student", clean_name(body.get("name"))
        if name is None:
            return JsonResponse({"error": "name: 1 to 40 characters"}, status=400)
    else:
        return JsonResponse({"error": "link: not a lesson of this server, or expired"}, status=403)

    identity = _seat(request, lesson.room, role)
    signed = AccessToken(settings.PURPLEUME_API_SECRET).mint(
        room=lesson.room,
        identity=identity,
        name=name,
        metadata=json.dumps({"role": role}),
        ttl=TOKEN_TTL,
        grants=GRANTS,
    )
    log.info("token %s %s", lesson.room, identity)
    return JsonResponse({"token": signed, "identity": identity, "role": role, "room": lesson.room})
