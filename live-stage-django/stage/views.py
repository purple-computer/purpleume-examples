import re
import time
import uuid

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_POST

from . import models as store
from . import purpleume
from .web import api, body, clean_name, client_ip, error, hit, limited, passcode_matches

VIEWER_RE = re.compile(r"^v-[0-9a-f-]{36}$")
HOST_SESSION_SECONDS = 12 * 3600


def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


@ensure_csrf_cookie
def watch_page(request):
    return render(request, "stage/watch.html")


@ensure_csrf_cookie
def host_page(request):
    return render(request, "stage/host.html")


# ---- Viewers: a random id in Django's session ----


def viewer_id(request, create=False) -> str | None:
    """The viewer's identity, made on the first visit. Viewers are anonymous
    here, so this is all the server knows about them."""
    vid = request.session.get("viewer")
    if vid and VIEWER_RE.match(vid):
        return vid
    if not create:
        return None
    vid = f"v-{uuid.uuid4()}"
    request.session["viewer"] = vid
    return vid


def slow_viewer(request, vid, kind, limit):
    """A 429 when this viewer, or their address, asks too often."""
    if not hit(f"{kind}:id:{vid}", limit, 60) or not hit(f"{kind}:ip:{client_ip(request)}", limit * 20, 60):
        return error("too many requests, slow down", 429)
    return None


@api
@require_POST
def join(request):
    """POST {"name"}: a viewer starts watching. The server decides the room,
    the identity and what the token allows."""
    vid = viewer_id(request, create=True)
    if slow := slow_viewer(request, vid, "join", 20):
        return slow
    viewer = store.touch(vid, clean_name(body(request).get("name")))
    return JsonResponse({"state": viewer.state, "token": purpleume.viewer_token(viewer)})


@api
@require_POST
def token(request):
    """POST: a new token for where the viewer is now. The page asks when it
    moves between the audience and the stage, and the SDK (getToken) when it
    reconnects."""
    vid = viewer_id(request)
    if not vid:
        return error("join first", 404)
    if slow := slow_viewer(request, vid, "token", 30):
        return slow
    viewer = store.touch(vid)
    return JsonResponse({"state": viewer.state, "token": purpleume.viewer_token(viewer)})


@api
@require_POST
def me(request):
    """POST: where the viewer is now. The page asks every 2 seconds while the
    hand is up or the viewer is on stage, which also says the page is open."""
    vid = viewer_id(request)
    if not vid:
        return error("join first", 404)
    if slow := slow_viewer(request, vid, "me", 60):
        return slow
    return JsonResponse({"state": store.touch(vid).state})


@api
@require_POST
def hand(request):
    """POST {"raised"}: raises or lowers the viewer's hand."""
    vid = viewer_id(request)
    if not vid:
        return error("join first", 404)
    if slow := slow_viewer(request, vid, "hand", 20):
        return slow
    return JsonResponse({"state": store.set_hand(vid, body(request).get("raised") is True).state})


@api
@require_POST
def leave_stage(request):
    """POST: a guest steps off the stage by themselves."""
    vid = viewer_id(request)
    if vid and not slow_viewer(request, vid, "leave", 10):
        purpleume.send_to_audience(vid)
    return HttpResponse(status=204)


# ---- The host: a passcode, then a flag in the session for 12 hours ----


def is_host(request) -> bool:
    return request.session.get("host_until", 0) > time.time()


@api
@require_POST
def host_sign_in(request):
    # Few attempts per address, so the passcode cannot be guessed quickly.
    if slow := limited(request, "sign-in", 10, 600):
        return slow
    if not passcode_matches(body(request).get("passcode"), settings.HOST_PASSCODE, "HOST_PASSCODE", 12):
        return error("wrong passcode", 401)
    request.session.cycle_key()
    request.session["host_until"] = time.time() + HOST_SESSION_SECONDS
    return HttpResponse(status=204)


@api
@require_POST
def host_sign_out(request):
    request.session.pop("host_until", None)
    return HttpResponse(status=204)


def host_only(view):
    def wrapper(request, *args, **kwargs):
        if not is_host(request):
            return error("sign in as the host", 401)
        if slow := limited(request, f"host-{view.__name__}", 120, 60):
            return slow
        return view(request, *args, **kwargs)

    wrapper.__name__ = view.__name__
    return wrapper


@api
@require_POST
@host_only
def host_stage(request):
    """POST: raised hands and the guests on stage. The host's page asks every 2 seconds."""
    hands, stage = store.hands_and_stage()

    def show(v):
        return {"id": v.id, "name": v.name, "identity": v.stage_identity or None}

    return JsonResponse({"hands": [show(v) for v in hands], "stage": [show(v) for v in stage]})


def viewer_in(request) -> str | None:
    vid = body(request).get("viewer")
    return vid if isinstance(vid, str) and VIEWER_RE.match(vid) else None


@api
@require_POST
@host_only
def host_bring(request):
    """POST {"viewer"}: brings a viewer whose hand is up on stage. Their page
    notices within 2 seconds, asks for a token that can publish, and joins again."""
    vid = viewer_in(request)
    if not vid:
        return error("viewer is required", 400)
    result = store.bring(vid)
    if result == "full":
        return error("the stage is full", 409)
    if result == "not_raised":
        return error("that hand is no longer up", 409)
    return HttpResponse(status=204)


@api
@require_POST
@host_only
def host_send_back(request):
    """POST {"viewer"}: sends a guest back to the audience."""
    vid = viewer_in(request)
    if not vid:
        return error("viewer is required", 400)
    purpleume.send_to_audience(vid)
    return HttpResponse(status=204)


@api
@require_POST
@host_only
def host_token(request):
    return JsonResponse({"token": purpleume.host_token()})


@api
@require_POST
@host_only
def host_whip(request):
    """POST: the settings for broadcasting from OBS over WHIP. The bearer token is the stream key."""
    return JsonResponse({"server": purpleume.WHIP_URL, "token": purpleume.whip_token(), "hours": purpleume.WHIP_HOURS})
