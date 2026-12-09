"""POST /webhooks/purpleume and GET /healthz."""

import logging

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST
from purpleume import WebhookSignatureError, verify_webhook_request

from .events import record_event

log = logging.getLogger("webhooks")


# purpleume:excerpt start
@csrf_exempt  # purpleUMe has no CSRF token; the signature decides what is trusted
@require_POST
def purpleume_webhook(request: HttpRequest) -> HttpResponse:
    secret = settings.PURPLEUME_WEBHOOK_SECRET
    if not secret:
        log.error("Set PURPLEUME_WEBHOOK_SECRET (see .env.example); webhooks are refused until then.")
        return HttpResponse(status=500)
    try:
        # request.body is the bytes exactly as sent. Read nothing else first
        # (not request.POST, not json.loads): the signature covers these bytes.
        # The SDK checks the HMAC, the 5 minutes of tolerance, and parses the event.
        event = verify_webhook_request(request.body, request.headers, secret)
    except WebhookSignatureError as e:
        log.warning("Rejected a delivery: %s", e.reason)
        return HttpResponse(status=400)

    # False for a repeat. Either way the answer is 2xx, so the retries stop.
    record_event(event)
    return HttpResponse(status=200)
# purpleume:excerpt end


@require_GET
def healthz(request: HttpRequest) -> HttpResponse:
    return JsonResponse({"ok": True})
