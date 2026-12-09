"""Every call, for staff at /admin/: who called from which page, which agent
answered, and when."""

from django.contrib import admin

from .models import SupportCall


@admin.register(SupportCall)
class SupportCallAdmin(admin.ModelAdmin):
    list_display = ["created_at", "name", "origin", "state", "agent", "accepted_at", "ended_at"]
    list_filter = ["state", "origin"]
    search_fields = ["name", "page", "ticket"]
    readonly_fields = [f.name for f in SupportCall._meta.fields]
