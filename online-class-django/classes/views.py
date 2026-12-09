import json

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from purpleume import NotFoundError

from . import purpleume
from .models import TEACHER_IDENTITY, Classroom, Student, new_class_code, remove_ended
from .web import api, body, clean_name, error, hit, limited, passcode_matches

def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


@ensure_csrf_cookie
def home(request):
    """The one page: the two forms, the teacher's class and the student's
    class. The script asks /api/me which one to show."""
    return render(request, "classes/home.html")


# ---- Who is behind the session ----
#
# request.session["class"] is {"role", "code", "identity"} for the teacher, and
# also "name" for a student. Django keeps it on the server; the browser holds
# only the session key, in an HTTP-only cookie.


def current(request) -> dict | None:
    session = request.session.get("class")
    return session if isinstance(session, dict) else None


def start_session(request, session: dict) -> None:
    """A new session key, whatever the visitor had before."""
    request.session.flush()
    request.session["class"] = session


def slow(request, kind: str, limit: int, window: int = 60):
    """A 429 over `limit` per session, or four times that per address."""
    who = request.session.session_key or ""
    if who and not hit(f"{kind}:id:{who}", limit, window):
        return error("too many requests, slow down", 429)
    return limited(request, kind, limit * 4, window)


# ---- Starting and joining a class ----


@api
@require_POST
def teacher(request):
    """POST {"passcode"}: the teacher signs in and starts a class. The server
    makes the class code and the room name."""
    # Few tries per address, so the passcode cannot be guessed by trying.
    if too_many := limited(request, "teacher", 10, 600):
        return too_many
    if not passcode_matches(body(request).get("passcode"), settings.TEACHER_PASSCODE, "TEACHER_PASSCODE", 8):
        return error("wrong passcode", 401)
    # Classes older than six hours go, with their students, so their codes can be used again.
    remove_ended()
    for _ in range(5):
        try:
            with transaction.atomic():
                classroom = Classroom.objects.create(code=new_class_code())
        except IntegrityError:
            continue  # the code is taken
        start_session(request, {"role": "teacher", "code": classroom.code, "identity": TEACHER_IDENTITY})
        return JsonResponse({"code": classroom.code})
    return error("try again", 503)


@api
@require_POST
def join(request):
    """POST {"code", "name"}: a student joins with the class code. The server
    makes the identity and looks up the room."""
    if too_many := limited(request, "join", 20, 60):
        return too_many
    data = body(request)
    code = data.get("code").strip().upper() if isinstance(data.get("code"), str) else ""
    name = clean_name(data.get("name"))
    if not name:
        return error("enter your name", 400)
    classroom = Classroom.live_or_none(code)
    if classroom is None:
        return error("no class with this code", 404)
    student = Student.objects.create(classroom=classroom, name=name)
    start_session(request, {"role": "student", "code": code, "identity": student.identity, "name": name})
    return JsonResponse({"code": code})


@api
@require_GET
def me(request):
    """GET: who the visitor is in which class, so that a reload goes back into
    the class. Also asked by a student page that may have missed a message
    from the server."""
    session = current(request)
    # Not an error: most visitors are not in a class yet.
    if session is None:
        return JsonResponse({"role": None})
    if too_many := slow(request, "me", 60):
        return too_many
    if Classroom.live_or_none(session["code"]) is None:
        return JsonResponse({"role": None, "ended": True})
    if session["role"] == "teacher":
        return JsonResponse({"role": "teacher", "code": session["code"]})
    allowed = Student.objects.filter(identity=session["identity"], allowed=True).exists()
    return JsonResponse({"role": "student", "code": session["code"], "name": session["name"], "allowed": allowed})


@api
@require_POST
def token(request):
    """POST: a connection token for the visitor's class. The page asks to
    join, to join again after the teacher allowed or stopped them speaking,
    and the SDK (getToken) when it reconnects."""
    session = current(request)
    if session is None:
        return error("not in a class", 404)
    if too_many := slow(request, "token", 30):
        return too_many
    classroom = Classroom.live_or_none(session["code"])
    if classroom is None:
        return error("the class has ended", 410)
    return JsonResponse({"token": purpleume.mint_for(session, classroom.room)})


@api
@require_POST
def leave(request):
    """POST: a student leaves. To come back they join again with the code, as a new student."""
    request.session.flush()
    return HttpResponse(status=204)


# ---- The teacher's controls ----


def present(call) -> bool:
    """Runs a REST call; False when the student (or the room) is not there right now."""
    try:
        call()
        return True
    except NotFoundError:
        return False


@api
@require_POST
def speak(request):
    """POST {"identity", "allowed"}: the teacher lets a student speak, or stops them.

    A token's grants are fixed for the connection it opens. So the server
    records the decision and tells the student's page with a message; the page
    then joins again with a new token, which carries the new grants."""
    session = current(request)
    if session is None or session["role"] != "teacher":
        return error("teachers only", 403)
    if too_many := slow(request, "speak", 60):
        return too_many
    data = body(request)
    allowed = data.get("allowed") is True
    identity = data.get("identity")
    student = Student.objects.filter(identity=identity, classroom_id=session["code"]).first() if isinstance(identity, str) else None
    if student is None:
        return error("no such student in this class", 404)
    classroom = Classroom.live_or_none(session["code"])
    if classroom is None:
        return error("the class has ended", 410)
    student.allowed = allowed
    student.save(update_fields=["allowed"])

    # Stopping does not wait for the student's page: from now on the room
    # forwards nothing this identity publishes, also from a page that does not
    # play along. Allowing again lifts that first.
    muted = present(lambda: purpleume.rest().participants.mute(classroom.room, identity, muted=not allowed, sources=["camera", "microphone"]))
    # Sent by the server, so it arrives without `from`: the student's page
    # trusts only such messages for this topic.
    delivered = present(
        lambda: purpleume.rest().rooms.send_message(classroom.room, json.dumps({"allowed": allowed}), topic="speak", to=[identity])
    )
    return JsonResponse({"allowed": allowed, "delivered": delivered and muted})


@api
@require_POST
def end(request):
    """POST: the teacher ends the class. Everyone is disconnected, and the class code stops working."""
    session = current(request)
    if session is None or session["role"] != "teacher":
        return error("teachers only", 403)
    classroom = Classroom.objects.filter(code=session["code"]).first()
    if classroom is not None:
        room = classroom.room
        # The class goes first, so that nobody gets a new token for the room.
        classroom.delete()
        present(lambda: purpleume.rest().rooms.close(room))  # not found: nobody was in the room
    request.session.flush()
    return HttpResponse(status=204)
