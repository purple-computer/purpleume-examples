import logging
import uuid

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_POST
from purpleume import Grants

from .forms import NewMeetingForm
from .models import Meeting
from .purpleume import access_token
from .web import ConfigError, api, body, clean_name, error, limited, passcode_matches

log = logging.getLogger(__name__)

# Seconds a token is valid for joining. People already in the meeting stay;
# the SDK asks for a new token through getToken when it reconnects.
TOKEN_TTL = 600

# Written out: a token without grants allows everything. Screen share needs
# "screen" in sources; nobody here sends messages.
ATTENDEE_GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=False)


def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


def home(request):
    """GET: the passcode form. POST: a new meeting link. The passcode stands in
    for your sign-in: in your app, signed-in users create meetings."""
    form = NewMeetingForm(request.POST or None)
    status = 200
    if request.method == "POST" and form.is_valid():
        # Few tries per address, so the passcode cannot be guessed by trying.
        if limited(request, "new-meeting", 10, 600):
            form.add_error(None, "Too many tries. Wait 10 minutes.")
            status = 429
        else:
            try:
                ok = passcode_matches(form.cleaned_data["passcode"], settings.HOST_PASSCODE, "HOST_PASSCODE", 12)
            except ConfigError as err:
                form.add_error(None, str(err))
                ok, status = None, 500
            if ok:
                meeting = Meeting.objects.create()
                log.info("meeting %s created", meeting.code)
                return redirect("meeting", code=meeting.code)
            if ok is False:
                form.add_error("passcode", "Wrong passcode.")
                status = 403
    return render(request, "meetings/home.html", {"form": form, "configured": bool(settings.PURPLEUME_API_SECRET)}, status=status)


@ensure_csrf_cookie
def meeting_page(request, code):
    meeting = get_object_or_404(Meeting, code=code)
    attendee = request.session.get("attendee") or {}
    name = attendee.get("name", "") if attendee.get("meeting") == meeting.code else ""
    return render(request, "meetings/meeting.html", {"meeting": meeting, "name": name})


@api
@require_POST
def join(request, code):
    """POST {"name"}: anyone with the link enters a name. The server makes the
    identity and keeps it, with the meeting, in the session: the same person
    after a reload, and nobody can pick someone else's."""
    meeting = Meeting.objects.filter(code=code).first()
    if meeting is None:
        return error("no such meeting", 404)
    if slow := limited(request, "join", 30, 60):
        return slow
    name = clean_name(body(request).get("name"))
    if not name:
        return error("enter your name", 400)
    request.session["attendee"] = {"meeting": meeting.code, "identity": f"u-{uuid.uuid4()}", "name": name}
    return HttpResponse(status=204)


# purpleume:excerpt start
@api
@require_POST
def token(request, code):
    """POST: a token for the meeting's room, for the person who entered their
    name for this meeting. The page asks again when the SDK reconnects
    (getToken)."""
    meeting = Meeting.objects.filter(code=code).first()
    if meeting is None:
        return error("no such meeting", 404)
    attendee = request.session.get("attendee")
    if not attendee:
        return error("enter your name first", 401)
    # A session from another meeting does not open this one.
    if attendee["meeting"] != meeting.code:
        return error("enter your name for this meeting", 403)
    if slow := limited(request, "token", 60, 60):
        return slow

    signed = access_token().mint(
        # Both from the server: the room from the meeting row, the identity
        # from the session.
        room=meeting.room,
        identity=attendee["identity"],
        name=attendee["name"],
        ttl=TOKEN_TTL,
        grants=ATTENDEE_GRANTS,
    )
    return JsonResponse({"token": signed})
# purpleume:excerpt end
