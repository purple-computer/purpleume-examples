from django.contrib import admin

from .models import Meeting


@admin.register(Meeting)
class MeetingAdmin(admin.ModelAdmin):
    list_display = ["code", "room", "created_at"]
    readonly_fields = ["code", "created_at"]
