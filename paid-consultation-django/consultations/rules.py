"""The rules of the service, without any I/O, so that they can be tested."""

from dataclasses import dataclass
from datetime import datetime, timedelta

# People can join this long before the start, to check their camera.
JOIN_EARLY = timedelta(minutes=5)
# A token is for joining: ten minutes, or less near the end of the slot.
TOKEN_TTL_SECONDS = 600
# The shortest token purpleUMe accepts.
MIN_TOKEN_TTL_SECONDS = 60
# The Checkout Session expires after 30 minutes (the shortest Stripe allows).
# The slot is held a minute longer, so nobody else can take it while the
# first client can still pay.
CHECKOUT_EXPIRES_SECONDS = 30 * 60
HOLD = timedelta(seconds=CHECKOUT_EXPIRES_SECONDS + 60)

MIN_MINUTES = 15
MAX_MINUTES = 120
# In the smallest unit of the currency (cents). Stripe's minimum for USD is 50.
MIN_PRICE = 50
MAX_PRICE = 100_000
# Slots can be published up to this far ahead.
MAX_AHEAD = timedelta(days=90)


def slot_error(start: datetime | None, minutes, price, now: datetime) -> str | None:
    """Checks a slot the consultant wants to publish. An error message, or None."""
    if start is None or start <= now:
        return "The start must be in the future."
    if start > now + MAX_AHEAD:
        return "The start must be within 90 days."
    if not isinstance(minutes, int) or isinstance(minutes, bool) or not MIN_MINUTES <= minutes <= MAX_MINUTES:
        return f"The length must be {MIN_MINUTES} to {MAX_MINUTES} minutes."
    if not isinstance(price, int) or isinstance(price, bool) or not MIN_PRICE <= price <= MAX_PRICE:
        return "The price must be from 0.50 to 1,000.00."
    return None


@dataclass
class TokenDecision:
    ok: bool
    ttl: int = 0
    status: int = 200
    error: str = ""


def token_decision(status: str, start: datetime, end: datetime, now: datetime) -> TokenDecision:
    """Whether a participant of this booking may get a token now, and for how
    long. Only a paid booking, only from JOIN_EARLY before the start until the
    end. The token never outlives the slot: whoever leaves after the end
    cannot come back with it."""
    if status != "paid":
        return TokenDecision(False, status=403, error="not_paid")
    if now < start - JOIN_EARLY:
        return TokenDecision(False, status=403, error="too_early")
    left = int((end - now).total_seconds())
    if left < MIN_TOKEN_TTL_SECONDS:
        return TokenDecision(False, status=409, error="ended")
    return TokenDecision(True, ttl=min(TOKEN_TTL_SECONDS, left))
