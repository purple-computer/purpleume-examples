from django.contrib import admin

from .models import Booking, Slot


@admin.register(Slot)
class SlotAdmin(admin.ModelAdmin):
    list_display = ["start", "end", "price", "holder"]


@admin.register(Booking)
class BookingAdmin(admin.ModelAdmin):
    list_display = ["client_name", "start", "status", "closed"]
    list_filter = ["status", "closed"]
    # Only Stripe's webhook makes a booking paid.
    readonly_fields = ["status", "checkout_session_id", "room"]
