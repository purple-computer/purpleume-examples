"""Reports and bans for staff, at /admin/. Deleting a Ban lets that visitor
or address be matched again."""

from django.contrib import admin

from .models import Ban, Report


@admin.register(Report)
class ReportAdmin(admin.ModelAdmin):
    list_display = ["created_at", "reported", "reporter", "room"]
    search_fields = ["reported", "reporter", "room"]
    readonly_fields = ["room", "reporter", "reported", "created_at"]


@admin.register(Ban)
class BanAdmin(admin.ModelAdmin):
    list_display = ["key", "reason", "until", "created_at"]
    list_filter = ["reason"]
    search_fields = ["key"]
