"""The demo page, the agents' console, and the JSON views of the widget and
the console."""

import functools
import json
import logging
import re
import uuid
from urllib.parse import urlsplit

from django.contrib.auth.decorators import login_required, user_passes_test
from django.core.exceptions import ImproperlyConfigured
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST

from . import calls, clients, tickets
from .models import SupportCall
from .ratelimit import over_limit

log = logging.getLogger(__name__)


@require_GET
def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


@require_GET
def demo(request):
    """Stands for your customer's website: one script tag adds the widget."""
    return render(request, "support/demo.html")


# ---- Helpers ----


def _json_body(request) -> dict:
    try:
        body = json.loads(request.body or b"{}")
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def clean(value, limit: int) -> str:
    """Trims, drops control characters, and cuts to `limit` characters."""
    if not isinstance(value, str):
        return ""
    return re.sub(r"[\x00-\x1f\x7f]", " ", value).strip()[:limit]


def clean_page(value, origin: str) -> str:
    """The page the visitor was on, when it is an http(s) URL of the calling site."""
    try:
        parts = urlsplit(str(value))
    except ValueError:
        return ""
    if parts.scheme not in ("http", "https") or f"{parts.scheme}://{parts.netloc}" != origin:
        return ""
    return clean(parts.geturl(), 300)


def _config_errors(view):
    """Turns a missing setting into a 500 that says what to do."""

    @functools.wraps(view)
    def wrapped(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except ImproperlyConfigured as err:
            log.error("%s", err)
            return JsonResponse({"error": str(err)}, status=500)

    return wrapped


# ---- The widget: any allowed site, no cookies ----


def widget_endpoint(view):
    """A view the widget calls from the customer's site. The browser always
    sends Origin on these requests (POST with JSON, and the preflight before
    it), and a page cannot change it: only allowed sites get the CORS headers
    that let them read the answer. A script outside a browser can send any
    Origin, so this decides which sites can embed the widget; it is not a
    sign-in. No cookies are used, so there is no CSRF token either: the
    ticket and its key are the credentials."""

    @csrf_exempt
    @never_cache
    @functools.wraps(view)
    def wrapped(request, *args, **kwargs):
        origin = request.headers.get("Origin")
        if not clients.origin_allowed(request, origin):
            response = JsonResponse({"error": "this site may not use the widget"}, status=403)
        elif request.method == "OPTIONS":
            response = HttpResponse(status=204)
        elif request.method != "POST":
            response = HttpResponse(status=405)
        else:
            response = _config_errors(view)(request, *args, **kwargs)
        if clients.origin_allowed(request, origin):
            response["Access-Control-Allow-Origin"] = origin
            response["Access-Control-Allow-Methods"] = "POST"
            response["Access-Control-Allow-Headers"] = "content-type"
            response["Access-Control-Max-Age"] = "600"
        response["Vary"] = "Origin"
        return response

    return wrapped


@widget_endpoint
def visitor_call(request):
    """{"name", "page"}: the widget's button. Puts the visitor in the queue
    and gives the widget its ticket and a key that only it holds."""
    ip = clients.ip(request)
    # A few calls per address, so that one script cannot fill the queue.
    if ip and over_limit(f"call:ip:{ip}", 5, 600):
        return JsonResponse({"error": "too many requests, slow down"}, status=429)
    body = _json_body(request)
    origin = request.headers["Origin"]
    created = tickets.create(clean(body.get("name"), 40) or "Visitor", clean_page(body.get("page"), origin), origin)
    if created is None:
        return JsonResponse({"error": "every agent is busy, try again in a few minutes"}, status=503)
    call, key = created
    log.info("visitor waiting in %s from %s", call.room, origin)
    return JsonResponse({"ticket": str(call.ticket), "key": key})


# purpleume:excerpt start
@widget_endpoint
def visitor_wait(request):
    """{"ticket", "key"}: the widget asks every 2 seconds while it waits. Once
    an agent answers, the answer carries the visitor's token. The SDK also
    calls it (getToken) for a new token when it reconnects."""
    body = _json_body(request)
    call = tickets.visitor_call(body.get("ticket"), body.get("key"))
    if call is None:
        return JsonResponse({"status": "ended"}, status=404)
    if over_limit(f"wait:{call.ticket}", 60, 60):
        return JsonResponse({"error": "too many requests, slow down"}, status=429)
    if call.state == SupportCall.State.ENDED:
        return JsonResponse({"status": "ended"})
    if call.state == SupportCall.State.WAITING:
        return JsonResponse({"status": "waiting", "position": tickets.position(call)})
    # Answered: a token for this visitor's room only, camera and microphone.
    token = calls.mint(room=call.room, identity=call.visitor_identity, name=call.name, agent=False)
    return JsonResponse({"status": "accepted", "token": token, "agentName": _display_name(call.agent)})
# purpleume:excerpt end


@widget_endpoint
def visitor_end(request):
    """{"ticket", "key"}: the visitor left the queue or hung up."""
    body = _json_body(request)
    call = tickets.visitor_call(body.get("ticket"), body.get("key"))
    if call is not None:
        tickets.end(call)
    return JsonResponse({"status": "ended"})


# ---- The agents' console: staff users of this Django site ----


def _display_name(user) -> str:
    return (user.get_full_name() or user.get_username()) if user else "Support"


def _agent_identity(user) -> str:
    return f"agent-{user.pk}"


def is_agent(user) -> bool:
    """Who may answer: staff users. Change this to a group or a permission
    of your own (user.has_perm) if not every staff member answers calls."""
    return user.is_active and user.is_staff


def agent_api(view):
    """Console views: 401 instead of the login page, 403 for non-agents. The
    session cookie and Django's CSRF check keep other sites out."""

    @never_cache
    @functools.wraps(view)
    def wrapped(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return JsonResponse({"error": "sign in first"}, status=401)
        if not is_agent(request.user):
            return JsonResponse({"error": "agents only"}, status=403)
        return _config_errors(view)(request, *args, **kwargs)

    return wrapped


def _ticket_of(request):
    try:
        return uuid.UUID(str(_json_body(request).get("id")))
    except ValueError:
        return None


@login_required
@user_passes_test(is_agent)
@ensure_csrf_cookie
def agent_console(request):
    return render(request, "support/agent.html", {"agent_name": _display_name(request.user)})


@require_GET
@agent_api
def agent_queue(request):
    """The visitors who are waiting, oldest first."""
    now = timezone.now()
    return JsonResponse(
        {
            "waiting": [
                {"id": str(c.ticket), "name": c.name, "page": c.page, "site": c.origin, "waitedSeconds": max(0, round((now - c.created_at).total_seconds()))}
                for c in tickets.waiting()
            ]
        }
    )


@require_POST
@agent_api
def agent_accept(request):
    """{"id"}: the agent answers a visitor. Only one agent gets each visitor;
    the others get 409."""
    ticket = _ticket_of(request)
    if ticket is None:
        return JsonResponse({"error": "id is missing"}, status=400)
    call = tickets.accept(ticket, request.user)
    if call is None:
        return JsonResponse({"error": "someone else answered, or the visitor left"}, status=409)
    token = calls.mint(room=call.room, identity=_agent_identity(request.user), name=_display_name(request.user), agent=True)
    return JsonResponse({"token": token, "visitor": {"name": call.name, "page": call.page, "site": call.origin}})


@require_POST
@agent_api
def agent_token(request):
    """{"id"}: a new token for a call this agent answered (getToken)."""
    call = tickets.agent_call(_ticket_of(request), request.user)
    if call is None:
        return JsonResponse({"error": "no such call"}, status=404)
    return JsonResponse({"token": calls.mint(room=call.room, identity=_agent_identity(request.user), name=_display_name(request.user), agent=True)})


@require_POST
@agent_api
def agent_end(request):
    """{"id"}: the agent hung up. The room is closed, so the visitor's widget
    leaves the call too."""
    ticket = _ticket_of(request)
    call = SupportCall.objects.filter(pk=ticket, agent=request.user).first() if ticket else None
    if call is None:
        return JsonResponse({"error": "no such call"}, status=404)
    tickets.end(call)
    return JsonResponse({"status": "ended"})
