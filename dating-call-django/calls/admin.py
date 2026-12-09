"""Calls, reports and matches for staff, in the Django admin."""

from django.contrib import admin

from .models import Block, Call, Match, Report


@admin.register(Call)
class CallAdmin(admin.ModelAdmin):
    list_display = ("id", "caller", "callee", "state", "reason", "created", "ended_at")
    list_filter = ("state", "reason")
    readonly_fields = ("id", "caller", "callee", "created", "answered_at", "ended_at", "caller_seen", "callee_seen")


@admin.register(Report)
class ReportAdmin(admin.ModelAdmin):
    list_display = ("created", "reporter", "reported", "call", "reviewed")
    list_filter = ("reviewed",)
    list_editable = ("reviewed",)


@admin.register(Block)
class BlockAdmin(admin.ModelAdmin):
    list_display = ("blocker", "blocked", "until")


@admin.register(Match)
class MatchAdmin(admin.ModelAdmin):
    list_display = ("user_a", "user_b", "created")
