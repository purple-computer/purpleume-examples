"""Tutors are users: add them under Users at /admin/."""

from django.contrib import admin

from .models import Lesson


@admin.register(Lesson)
class LessonAdmin(admin.ModelAdmin):
    list_display = ["room", "tutor", "created_at", "expires_at"]
    list_filter = ["tutor"]
