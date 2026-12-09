from django.contrib import admin

from . import service
from .models import LedgerEntry, Reader, Reading, Wallet


@admin.register(Reader)
class ReaderAdmin(admin.ModelAdmin):
    list_display = ("name", "specialities", "rate_cents", "available_until")


@admin.register(Wallet)
class WalletAdmin(admin.ModelAdmin):
    list_display = ("user", "balance_cents")
    readonly_fields = ("balance_cents",)


@admin.register(LedgerEntry)
class LedgerEntryAdmin(admin.ModelAdmin):
    """Staff add a top-up here. In your app, your payment provider's webhook calls service.credit."""

    list_display = ("created_at", "wallet", "amount_cents", "note", "reading")
    fields = ("wallet", "amount_cents", "note")

    def has_change_permission(self, request, obj=None):
        return False  # the ledger is append-only

    def save_model(self, request, obj, form, change):
        entry = service.credit(obj.wallet.user, obj.amount_cents, obj.note or f"top-up by {request.user}")
        obj.pk = entry.entries.first().pk


@admin.register(Reading)
class ReadingAdmin(admin.ModelAdmin):
    list_display = ("created_at", "client", "reader", "end_reason", "seconds_together", "charged_minutes", "charged_cents")
    list_filter = ("reader", "end_reason")
    readonly_fields = [f.name for f in Reading._meta.fields]

    def has_add_permission(self, request):
        return False
