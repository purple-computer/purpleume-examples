import json
import logging
import urllib.error
import urllib.request
import uuid

from django.conf import settings
from django.contrib import messages
from django.core import signing
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_http_methods, require_POST
from purpleume import NotFoundError, WebhookSignatureError, verify_webhook_request

from . import purpleume
from .forms import InterviewForm, SignInForm
from .models import CRITERIA, Interview, Scorecard, WebhookEvent
from .web import ConfigError, api, body, clean_name, error, limited, passcode_matches

log = logging.getLogger(__name__)

RECORDER_IDENTITY = "recorder"


def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


# ---- Interviewers: a stand-in sign-in kept in Django's session ----


def interviewer_of(request) -> dict | None:
    """{"id": "interviewer-<uuid>", "name": ...} of a signed-in interviewer, or None."""
    return request.session.get("interviewer")


# ---- The candidate's link: /i/<id>/#k=<key> ----


def candidate_key(interview) -> str:
    """Only the server can make it (Django's SECRET_KEY); it is stored nowhere."""
    return signing.Signer(salt="job-interview candidate link").signature(interview.id)


def is_candidate_key(interview, given) -> bool:
    return isinstance(given, str) and constant_time_compare(given, candidate_key(interview))


def candidate_link(request, interview) -> str:
    # The key is after #, so it never reaches the server with the page request or its logs.
    return request.build_absolute_uri(reverse("candidate", args=[interview.id])) + f"#k={candidate_key(interview)}"


# ---- Pages ----


@ensure_csrf_cookie
def home(request):
    me = interviewer_of(request)
    if not me:
        return render(request, "interviews/sign_in.html", {"form": SignInForm()})
    interviews = [(i, candidate_link(request, i)) for i in Interview.objects.all()[:200]]
    return render(request, "interviews/home.html", {"me": me, "form": InterviewForm(), "interviews": interviews})


@require_POST
def sign_in(request):
    form = SignInForm(request.POST)
    status = 400
    if form.is_valid():
        if limited(request, "sign-in", 10, 600):
            form.add_error(None, "Too many tries. Wait 10 minutes.")
            status = 429
        else:
            try:
                ok = passcode_matches(form.cleaned_data["passcode"], settings.INTERVIEWER_PASSCODE, "INTERVIEWER_PASSCODE", 12)
            except ConfigError as err:
                form.add_error(None, str(err))
                ok, status = None, 500
            name = clean_name(form.cleaned_data["name"], 60)
            if ok and name:
                request.session.cycle_key()
                request.session["interviewer"] = {"id": f"interviewer-{uuid.uuid4()}", "name": name}
                return redirect("home")
            if ok is False:
                form.add_error("passcode", "Wrong passcode.")
                status = 403
    return render(request, "interviews/sign_in.html", {"form": form}, status=status)


@require_POST
def sign_out(request):
    request.session.flush()
    return redirect("home")


@require_POST
def schedule(request):
    me = interviewer_of(request)
    if not me:
        return redirect("home")
    form = InterviewForm(request.POST)
    if form.is_valid() and clean_name(form.cleaned_data["candidate_name"], 80) and clean_name(form.cleaned_data["position"], 80):
        interview = Interview.objects.create(
            candidate_name=clean_name(form.cleaned_data["candidate_name"], 80), position=clean_name(form.cleaned_data["position"], 80)
        )
        messages.success(request, candidate_link(request, interview))
        return redirect("home")
    interviews = [(i, candidate_link(request, i)) for i in Interview.objects.all()[:200]]
    return render(request, "interviews/home.html", {"me": me, "form": form, "interviews": interviews}, status=400)


@ensure_csrf_cookie
def interviewer_page(request, interview_id):
    me = interviewer_of(request)
    if not me:
        return redirect("home")
    interview = get_object_or_404(Interview, id=interview_id)
    card = interview.scorecards.filter(interviewer=me["id"]).first()
    context = {
        "interview": interview,
        "me": me,
        "page": {
            "id": interview.id,
            "me": me["id"],
            "criteria": CRITERIA,
            "card": {"scores": card.scores, "notes": card.notes} if card else None,
            "recorderReady": recorder_configured(),
        },
    }
    return render(request, "interviews/interviewer.html", context)


def summary(request, interview_id):
    if not interviewer_of(request):
        return redirect("home")
    interview = get_object_or_404(Interview, id=interview_id)
    return render(request, "interviews/summary.html", {"interview": interview, "cards": interview.scorecards.all(), "rows": interview.summary()})


@ensure_csrf_cookie
def candidate_page(request, interview_id):
    interview = get_object_or_404(Interview, id=interview_id)
    return render(request, "interviews/candidate.html", {"interview": interview})


# ---- JSON views ----


@api
@require_POST
def token(request, interview_id):
    """POST {"key"?}: a token for the interview's room. With the candidate's
    key: the candidate. Signed in: an interviewer. The page asks again on
    every reconnect."""
    interview = Interview.objects.filter(id=interview_id).first()
    if interview is None:
        return error("no such interview", 404)
    if interview.finished_at:
        return error("this interview has ended", 410)
    if slow := limited(request, "token", 60, 60):
        return slow
    me = interviewer_of(request)
    if me:
        # Panel members: camera, microphone and panel chat.
        return JsonResponse({"token": purpleume.token_for(interview, interviewer=me), "identity": me["id"], "role": "interviewer"})
    if is_candidate_key(interview, body(request).get("key")):
        # The candidate: camera and microphone, no messages. Panel chat is sent
        # with `to` the interviewers, so it never reaches this identity.
        return JsonResponse({"token": purpleume.token_for(interview), "identity": interview.candidate_identity, "role": "candidate"})
    return error("sign in, or open the link you were sent", 403)


@api
@require_POST
def consent(request, interview_id):
    """POST {"key", "consent": true}: the candidate agrees to be recorded.
    Stored with the time; the recorder starts only after."""
    interview = Interview.objects.filter(id=interview_id).first()
    data = body(request)
    if interview is None or not is_candidate_key(interview, data.get("key")):
        return error("no such interview", 404)
    if data.get("consent") is not True:
        return error("consent: true", 400)
    Interview.objects.filter(id=interview.id, consent_at__isnull=True).update(consent_at=timezone.now())
    return JsonResponse({"ok": True})


@api
@require_GET
def status(request, interview_id):
    """GET: consent and recording state, for the interviewer page."""
    if not interviewer_of(request):
        return error("sign in first", 401)
    interview = Interview.objects.filter(id=interview_id).first()
    if interview is None:
        return error("no such interview", 404)
    return JsonResponse(
        {
            "consentAt": interview.consent_at,
            "recording": {"state": interview.recording_state, "files": interview.recording_files, "error": interview.recording_error},
            "finishedAt": interview.finished_at,
        }
    )


def clean_scorecard(data) -> dict | None:
    """Known criteria, whole scores 1 to 5, notes up to 5,000 characters."""
    scores, notes = data.get("scores"), data.get("notes")
    if not isinstance(notes, str) or len(notes) > 5000 or not isinstance(scores, dict):
        return None
    for k, v in scores.items():
        if k not in CRITERIA or not isinstance(v, int) or isinstance(v, bool) or not 1 <= v <= 5:
            return None
    return {"scores": scores, "notes": notes}


@api
@require_http_methods(["PUT"])
def scorecard(request, interview_id):
    """PUT {"scores", "notes"}: the signed-in interviewer's own scorecard. The
    candidate has no view that reads it."""
    me = interviewer_of(request)
    if not me:
        return error("sign in first", 401)
    interview = Interview.objects.filter(id=interview_id).first()
    if interview is None:
        return error("no such interview", 404)
    card = clean_scorecard(body(request))
    if card is None:
        return error("scores: 1 to 5 for known criteria; notes: up to 5,000 characters", 400)
    saved, _ = Scorecard.objects.update_or_create(interview=interview, interviewer=me["id"], defaults={"name": me["name"], **card})
    return JsonResponse({"savedAt": saved.updated_at})


def recorder_configured() -> bool:
    return bool(settings.RECORDER_URL and len(settings.RECORDER_SECRET) >= 16)


def start_recorder(room: str) -> None:
    """Asks the recorder to join the room. It answers at once and records until the room is empty."""
    if not recorder_configured():
        raise ConfigError("Set RECORDER_URL and RECORDER_SECRET (16 or more characters) to record (see the README).")
    req = urllib.request.Request(
        f"{settings.RECORDER_URL}/record",
        data=json.dumps({"room": room}).encode(),
        headers={"Authorization": f"Bearer {settings.RECORDER_SECRET}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10):
            pass
    except urllib.error.HTTPError as err:
        if err.code != 409:  # 409: it is recording this room already
            raise RuntimeError(f"the recorder answered {err.code}: {err.read(500).decode(errors='replace')}") from None


@api
@require_POST
def record(request, interview_id):
    """POST: ask the Go recorder to join the room. Refused until the
    candidate's consent is stored."""
    if not interviewer_of(request):
        return error("sign in first", 401)
    with transaction.atomic():
        interview = Interview.objects.filter(id=interview_id).first()
        if interview is None:
            return error("no such interview", 404)
        if not interview.consent_at:
            return error("the candidate has not agreed to be recorded", 409)
        if interview.recording_state in (Interview.Recording.STARTING, Interview.Recording.RECORDING):
            return JsonResponse({"state": interview.recording_state})
        interview.recording_state, interview.recording_files, interview.recording_error = Interview.Recording.STARTING, [], ""
        interview.save()
    try:
        start_recorder(interview.room)
    except (OSError, RuntimeError) as err:
        Interview.objects.filter(id=interview.id).update(recording_state=Interview.Recording.FAILED, recording_error=str(err)[:500])
        return error(f"the recorder did not start: {err}", 502)
    return JsonResponse({"state": "starting"})


@api
@require_POST
def remove(request, interview_id):
    """POST {"identity"}: disconnect someone who joined the wrong interview.
    Without a ban: the candidate may come back."""
    me = interviewer_of(request)
    if not me:
        return error("sign in first", 401)
    interview = Interview.objects.filter(id=interview_id).first()
    if interview is None:
        return error("no such interview", 404)
    identity = body(request).get("identity")
    if not isinstance(identity, str) or not identity or len(identity) > 128 or identity in (me["id"], RECORDER_IDENTITY):
        return error("identity: someone else in the room", 400)
    try:
        purpleume.rest().participants.remove(interview.room, identity)
    except NotFoundError:
        return error("not in the room", 404)
    return JsonResponse({"removed": identity})


@csrf_exempt  # the recorder has no CSRF token; RECORDER_SECRET decides
@api
@require_POST
def recordings(request):
    """POST {"room", "files", "error"?}: the recorder reports that it left the
    room and closed its files. Only the recorder has the secret."""
    if not recorder_configured():
        raise ConfigError("Set RECORDER_URL and RECORDER_SECRET (16 or more characters) to record (see the README).")
    if not constant_time_compare(request.headers.get("Authorization", ""), f"Bearer {settings.RECORDER_SECRET}"):
        return error("unauthorized", 401)
    data = body(request)
    files, report_error = data.get("files"), data.get("error")
    interview = Interview.of_room(data.get("room") or "") if isinstance(data.get("room"), str) else None
    if not isinstance(files, list) or len(files) > 100 or not all(isinstance(f, str) and 0 < len(f) <= 200 and "/" not in f and "\\" not in f for f in files):
        return error("room and files", 400)
    if interview is None:
        return error("no such interview", 404)
    interview.recording_files = files
    interview.recording_error = report_error[:500] if isinstance(report_error, str) else ""
    interview.recording_state = Interview.Recording.FAILED if interview.recording_error and not files else Interview.Recording.DONE
    interview.save()
    return JsonResponse({"ok": True})


# ---- purpleUMe's webhook: the recorder joined, the room finished ----


@csrf_exempt  # purpleUMe has no CSRF token; the signature decides what is trusted
@require_POST
def purpleume_webhook(request):
    secret = settings.PURPLEUME_WEBHOOK_SECRET
    if not secret:
        log.error("Set PURPLEUME_WEBHOOK_SECRET (see .env.example); webhooks are refused until then.")
        return HttpResponse(status=500)
    try:
        # request.body: the bytes exactly as sent, which the signature covers.
        event = verify_webhook_request(request.body, request.headers, secret)
    except WebhookSignatureError as err:
        log.warning("rejected a delivery: %s", err.reason)
        return HttpResponse(status=400)
    with transaction.atomic():
        # Deliveries can repeat: an event id seen before is skipped.
        try:
            with transaction.atomic():
                WebhookEvent.objects.create(id=event.id)
        except IntegrityError:
            return HttpResponse(status=200)
        if event.type in ("room.finished", "participant.joined"):
            interview = Interview.of_room(event.data.room.name)
            if interview and event.type == "room.finished":
                # Everyone has left: the interview is over. The recorder, if it was
                # in the room, closes its files and reports to /api/recordings.
                interview.finished_at = timezone.now()
                interview.save(update_fields=["finished_at"])
            elif interview and event.data.participant.identity == RECORDER_IDENTITY:
                Interview.objects.filter(id=interview.id, recording_state=Interview.Recording.STARTING).update(recording_state=Interview.Recording.RECORDING)
    return HttpResponse(status=200)
