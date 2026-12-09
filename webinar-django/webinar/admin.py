"""The stage and the attendance for staff, at /admin/. Presenters are users
with "Staff status", or members of the Presenters group."""

from django.contrib import admin

from .models import AttendanceEntry, StageQuestion


@admin.register(StageQuestion)
class StageQuestionAdmin(admin.ModelAdmin):
    list_display = ["created_at", "asker", "text", "approved_by", "room"]
    list_filter = ["room"]
    search_fields = ["text", "asker"]


@admin.register(AttendanceEntry)
class AttendanceEntryAdmin(admin.ModelAdmin):
    list_display = ["at", "kind", "name", "identity", "room"]
    list_filter = ["room", "kind"]
    search_fields = ["name", "identity"]
