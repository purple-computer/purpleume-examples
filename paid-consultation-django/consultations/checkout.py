"""Stripe Checkout and its webhook. Server-side only."""

import logging
from datetime import datetime

import stripe
from django.conf import settings

from .models import Booking, StripeEvent, mark_paid, release
from .rules import CHECKOUT_EXPIRES_SECONDS
from .web import ConfigError

log = logging.getLogger(__name__)


def client() -> stripe.StripeClient:
    if not settings.STRIPE_SECRET_KEY:
        raise ConfigError("Set STRIPE_SECRET_KEY (see .env.example).")
    if settings.STRIPE_API_BASE:
        return stripe.StripeClient(settings.STRIPE_SECRET_KEY, base_addresses={"api": settings.STRIPE_API_BASE})
    return stripe.StripeClient(settings.STRIPE_SECRET_KEY)


def create_checkout(booking: Booking, origin: str, now: datetime) -> tuple[str, str]:
    """A Checkout Session for one booking: its id and its address. The booking
    id goes in the metadata, and comes back in the webhook. The page Stripe
    sends the client back to only shows the status: it confirms nothing."""
    minutes = round((booking.end - booking.start).total_seconds() / 60)
    session = client().v1.checkout.sessions.create(
        params={
            "mode": "payment",
            # Cards only: the payment is complete when Checkout finishes.
            # Methods that settle later (bank debits, vouchers) would also need
            # the checkout.session.async_payment_succeeded event.
            "allowed_payment_method_types": ["card"],
            "line_items": [
                {
                    "quantity": 1,
                    "price_data": {
                        "currency": settings.CURRENCY,
                        "unit_amount": booking.price,
                        "product_data": {"name": f"Video consultation, {minutes} minutes"},
                    },
                }
            ],
            "client_reference_id": str(booking.id),
            "metadata": {"bookingId": str(booking.id)},
            # The slot is held a little longer than this (rules.HOLD).
            "expires_at": int(now.timestamp()) + CHECKOUT_EXPIRES_SECONDS,
            "success_url": f"{origin}/booking/{booking.id}",
            "cancel_url": f"{origin}/booking/{booking.id}",
        },
        # Asking twice for the same booking gives the same session.
        options={"idempotency_key": f"checkout-{booking.id}"},
    )
    if not session.url:
        raise RuntimeError("Stripe returned a Checkout Session without a URL")
    return session.id, session.url


def handle_webhook(raw_body: bytes, signature: str, secret: str, now: datetime) -> tuple[int, str]:
    """Verifies a Stripe webhook delivery and applies it. `raw_body` is the
    exact body of the request: the signature covers it, so it must not be
    parsed and serialized again first.

    Only a verified checkout.session.completed with payment_status "paid"
    makes a booking paid. Deliveries can repeat: an event id that was already
    handled is skipped. Event types this application does not use are
    accepted and ignored."""
    try:
        # Verifying needs the webhook secret only, not the API key.
        event = stripe.Webhook.construct_event(raw_body.decode("utf-8"), signature, secret)
    except (stripe.SignatureVerificationError, ValueError, UnicodeDecodeError):
        return 400, "bad signature"

    if StripeEvent.objects.filter(id=event.id).exists():
        return 200, "duplicate"

    note = "ignored"
    if event.type == "checkout.session.completed":
        session = event.data.object.to_dict()
        booking_id = (session.get("metadata") or {}).get("bookingId")
        if booking_id and session.get("payment_status") == "paid":
            note = mark_paid(booking_id, session.get("id"), now)
            if note == "conflict":
                # Someone else owns the slot. This cannot happen while the hold
                # outlasts the Checkout Session; if it does, refund the payment.
                log.error("paid for a taken slot: booking %s, session %s", booking_id, session.get("id"))
    elif event.type == "checkout.session.expired":
        session = event.data.object.to_dict()
        booking_id = (session.get("metadata") or {}).get("bookingId")
        if booking_id:
            release(booking_id, session.get("id"))
            note = "released"
    # Remembered after it was applied: if applying failed, Stripe delivers the
    # event again and it is applied then.
    StripeEvent.objects.get_or_create(id=event.id)
    log.info("stripe %s %s: %s", event.type, event.id, note)
    return 200, note
