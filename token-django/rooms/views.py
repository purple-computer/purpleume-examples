import logging

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_POST
from purpleume import AccessToken

from .grants import ROLE_GRANTS, TOKEN_TTL
from .models import Membership, identity_of

log = logging.getLogger(__name__)
_signer = None


def signer() -> AccessToken | None:
    """Tokens are signed locally, without a request to purpleUMe."""
    global _signer
    if _signer is None and settings.PURPLEUME_API_SECRET:
        _signer = AccessToken(settings.PURPLEUME_API_SECRET)
    return _signer


def healthz(request):
    return HttpResponse("ok", content_type="text/plain")


@login_required
def home(request):
    memberships = request.user.memberships.select_related("room").order_by("room__title")
    return render(request, "rooms/home.html", {"memberships": memberships})


@login_required
@ensure_csrf_cookie
def room_page(request, slug):
    membership = get_object_or_404(Membership.objects.select_related("room"), user=request.user, room__slug=slug)
    return render(request, "rooms/room.html", {"membership": membership})


# purpleume:excerpt start
@never_cache
@require_POST
def token(request, slug):
    # login_required would redirect to the login page; an API answers 401.
    if not request.user.is_authenticated:
        return JsonResponse({"error": "sign in first"}, status=401)
    tokens = signer()
    if tokens is None:
        return JsonResponse({"error": "Set PURPLEUME_API_SECRET on the server"}, status=500)
    # Rooms the user is not a member of look the same as rooms that do not exist.
    membership = Membership.objects.select_related("room").filter(user=request.user, room__slug=slug).first()
    if membership is None:
        return JsonResponse({"error": "no such room"}, status=404)
    room = membership.room
    identity = identity_of(request.user)
    signed = tokens.mint(
        room=room.name,
        identity=identity,
        name=request.user.get_full_name() or request.user.get_username(),
        ttl=TOKEN_TTL,
        grants=ROLE_GRANTS[membership.role],
        # 1080p is for the Business plan and up; a Free or Pro project refuses it.
        max_resolution=room.max_resolution,
    )
    log.info("token %s %s %s", identity, membership.role, room.name)
    return JsonResponse({"token": signed, "room": room.name, "identity": identity, "role": membership.role})
# purpleume:excerpt end
