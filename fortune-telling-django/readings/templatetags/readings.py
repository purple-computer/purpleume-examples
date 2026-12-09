from django import template
from django.conf import settings

register = template.Library()

#: Currencies without a minor unit: the amount is already whole yen.
ZERO_DECIMAL = {"jpy", "krw", "vnd"}


@register.filter
def money(cents) -> str:
    """1500 -> "15.00 USD"."""
    code = settings.CURRENCY
    if code in ZERO_DECIMAL:
        return f"{int(cents):,} {code.upper()}"
    return f"{int(cents) / 100:,.2f} {code.upper()}"
