from django.contrib import admin

from .models import Interview, Scorecard


class ScorecardInline(admin.TabularInline):
    model = Scorecard
    extra = 0


@admin.register(Interview)
class InterviewAdmin(admin.ModelAdmin):
    list_display = ["candidate_name", "position", "created_at", "consent_at", "recording_state", "finished_at"]
    inlines = [ScorecardInline]
