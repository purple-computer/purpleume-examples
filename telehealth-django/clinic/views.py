"""The clinician's lobby and visit pages, the patient's page, and the JSON
views they call. Every POST carries Django's CSRF token; the webhook alone
is checked by its signature instead."""

import functools
import logging

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import IntegrityError, transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from purpleume import WebhookSignatureError, verify_webhook_request

from . import calls
from .models import CLINICIANS_GROUP, Appointment, WebhookEvent, clinician_identity

log = logging.getLogger(__name__)
Status = Appointment.Status


@require_GET
def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


def is_clinician(user) -> bool:
    return user.is_authenticated and user.groups.filter(name=CLINICIANS_GROUP).exists()


def clinician_required(view):
    """Signed in (or sent to the login page) and in the Clinicians group (or 403)."""

    @login_required
    @functools.wraps(view)
    def wrapped(request, *args, **kwargs):
        if not is_clinician(request.user):
            return HttpResponse("Only clinicians can open this page.", status=403)
        return view(request, *args, **kwargs)

    return wrapped


def own_appointment(request, pk):
    """Another clinician's appointment looks the same as one that does not exist."""
    return get_object_or_404(Appointment, pk=pk, clinician=request.user)


# The clinician -------------------------------------------------------------


def todays_appointments(user):
    return Appointment.objects.filter(clinician=user, starts_at__date=timezone.localdate()).exclude(status=Status.FINISHED)


@clinician_required
@ensure_csrf_cookie
def lobby(request):
    return render(request, "clinic/lobby.html", {"appointments": todays_appointments(request.user)})


@never_cache
@clinician_required
def lobby_list(request):
    """The list part of the lobby, which the page fetches every few seconds."""
    return render(request, "clinic/_lobby_list.html", {"appointments": todays_appointments(request.user)})


@require_POST
@clinician_required
def admit(request, pk):
    """Lets a waiting patient in. Until now the patient's token view refuses."""
    with transaction.atomic():
        updated = Appointment.objects.filter(pk=pk, clinician=request.user, status=Status.WAITING).update(
            status=Status.ADMITTED, admitted_at=timezone.now()
        )
    if not updated:
        own_appointment(request, pk)  # 404 for someone else's
        return HttpResponse("This patient is not waiting.", status=409)
    log.info("admitted appointment %s", pk)
    return redirect("visit_clinician", pk=pk)


@require_POST
@clinician_required
def end(request, pk):
    """Ends the visit: no more tokens, and rooms.close disconnects both sides."""
    appointment = own_appointment(request, pk)
    Appointment.objects.filter(pk=pk).update(status=Status.FINISHED, ended_at=timezone.now())
    calls.close_room(appointment.room)
    log.info("ended appointment %s", pk)
    return redirect("lobby")


@clinician_required
@ensure_csrf_cookie
def visit_clinician(request, pk):
    appointment = own_appointment(request, pk)
    if appointment.status == Status.FINISHED:
        return redirect("lobby")
    return render(request, "clinic/visit_clinician.html", {"appointment": appointment})


@never_cache
@require_POST
def clinician_token(request, pk):
    # clinician_required would redirect to the login page; an API answers 401.
    if not request.user.is_authenticated:
        return JsonResponse({"error": "sign in first"}, status=401)
    if not is_clinician(request.user):
        return JsonResponse({"error": "clinicians only"}, status=403)
    appointment = Appointment.objects.filter(pk=pk, clinician=request.user).first()
    if appointment is None or appointment.status == Status.FINISHED:
        return JsonResponse({"error": "no such visit"}, status=404)
    name = request.user.get_full_name() or request.user.get_username()
    return JsonResponse({"token": calls.mint(appointment.room, clinician_identity(request.user), name)})


# The patient ---------------------------------------------------------------
# No account: the unguessable key in the link is what identifies the appointment.


@require_GET
@ensure_csrf_cookie
def visit_patient(request, key):
    appointment = get_object_or_404(Appointment, patient_key=key)
    return render(request, "clinic/visit_patient.html", {"appointment": appointment})


@require_POST
def check_in(request, key):
    """After the device check: the patient appears in the clinician's lobby."""
    appointment = get_object_or_404(Appointment, patient_key=key)
    if appointment.status == Status.SCHEDULED:
        Appointment.objects.filter(pk=appointment.pk, status=Status.SCHEDULED).update(status=Status.WAITING, checked_in_at=timezone.now())
    elif appointment.status == Status.FINISHED:
        return JsonResponse({"status": appointment.status}, status=409)
    return JsonResponse({"status": Appointment.objects.get(pk=appointment.pk).status})


@never_cache
@require_GET
def status(request, key):
    """The patient's page asks this every few seconds while it waits."""
    appointment = get_object_or_404(Appointment, patient_key=key)
    return JsonResponse({"status": appointment.status})


# purpleume:excerpt start
@never_cache
@require_POST
def patient_token(request, key):
    """The patient's token exists only after the clinician pressed Admit. A
    patient who is still waiting, or whose visit ended, gets 403: nobody can
    enter the visit early, or come back after it."""
    appointment = get_object_or_404(Appointment, patient_key=key)
    if appointment.status != Status.ADMITTED:
        return JsonResponse({"error": "not admitted", "status": appointment.status}, status=403)
    # The room and the identity come from the appointment, never from the browser.
    token = calls.mint(appointment.room, appointment.patient_identity(), appointment.patient_name)
    return JsonResponse({"token": token})
# purpleume:excerpt end


# purpleUMe -----------------------------------------------------------------


@csrf_exempt  # purpleUMe sends no CSRF token; the signature decides what is trusted
@require_POST
def purpleume_webhook(request):
    """room.started and room.finished: when each visit's call really began and ended."""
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

    if event.type not in ("room.started", "room.finished"):
        return HttpResponse(status=204)  # other types (and types added later) are ignored
    try:
        with transaction.atomic():
            # A delivery can arrive twice: the unique event id skips the repeat.
            WebhookEvent.objects.create(event_id=event.id, type=event.type)
            field = "room_started_at" if event.type == "room.started" else "room_finished_at"
            Appointment.objects.filter(room=event.data.room.name).update(**{field: event.created_at})
    except IntegrityError:
        pass
    return HttpResponse(status=204)
