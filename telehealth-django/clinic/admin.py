"""Staff create appointments here and copy the patient's link from the list."""

from django.contrib import admin
from django.contrib.auth import get_user_model
from django.utils.html import format_html

from .models import CLINICIANS_GROUP, Appointment


@admin.register(Appointment)
class AppointmentAdmin(admin.ModelAdmin):
    list_display = ["starts_at", "patient_name", "clinician", "status", "patient_link", "room_started_at", "room_finished_at"]
    list_filter = ["status", "clinician", ("starts_at", admin.DateFieldListFilter)]
    search_fields = ["patient_name"]
    readonly_fields = ["room", "patient_link", "checked_in_at", "admitted_at", "ended_at", "room_started_at", "room_finished_at"]
    fields = ["patient_name", "clinician", "starts_at", "status", *readonly_fields]

    @admin.display(description="Patient's link")
    def patient_link(self, obj):
        if not obj.pk:
            return "shown after saving"
        return format_html('<a href="/visit/{}/">/visit/{}/</a>', obj.patient_key, obj.patient_key)

    def formfield_for_foreignkey(self, db_field, request, **kwargs):
        if db_field.name == "clinician":
            kwargs["queryset"] = get_user_model().objects.filter(groups__name=CLINICIANS_GROUP)
        return super().formfield_for_foreignkey(db_field, request, **kwargs)
