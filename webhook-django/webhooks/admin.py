from django.contrib import admin

from .models import Attendance, ModerationFlag, RoomSession, WebhookEvent


@admin.register(ModerationFlag)
class ModerationFlagAdmin(admin.ModelAdmin):
    list_display = ["flagged_at", "room_name", "identity", "category", "action", "score", "reviewed"]
    list_filter = ["reviewed", "category", "action"]
    search_fields = ["room_name", "identity", "incident_id"]
    list_editable = ["reviewed"]


@admin.register(RoomSession)
class RoomSessionAdmin(admin.ModelAdmin):
    list_display = ["room_name", "started_at", "finished_at", "participant_minutes", "peak_participants"]
    search_fields = ["room_name", "room_sid"]


@admin.register(Attendance)
class AttendanceAdmin(admin.ModelAdmin):
    list_display = ["room_name", "identity", "name", "joined_at", "left_at", "leave_reason", "duration_seconds"]
    list_filter = ["leave_reason"]
    search_fields = ["room_name", "identity", "participant_sid"]


@admin.register(WebhookEvent)
class WebhookEventAdmin(admin.ModelAdmin):
    list_display = ["created", "type", "event_id", "via", "received_at"]
    list_filter = ["type", "via"]
    search_fields = ["event_id"]
    readonly_fields = ["event_id", "type", "created", "received_at", "via", "payload"]
