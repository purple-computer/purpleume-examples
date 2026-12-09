from django.contrib import admin

from .models import Viewer


@admin.register(Viewer)
class ViewerAdmin(admin.ModelAdmin):
    list_display = ["id", "name", "state", "stage_identity", "seen"]
    list_filter = ["state"]
