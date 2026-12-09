from django.contrib import admin
from django.urls import include, path

from webinar import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.index, name="index"),
    path("join/", views.join, name="join"),
    path("attendance/", views.attendance, name="attendance"),
    path("api/token/", views.token),
    path("api/stage/", views.stage),
    path("api/vote/", views.vote),
    path("api/webhooks/purpleume/", views.purpleume_webhook),
    path("accounts/", include("django.contrib.auth.urls")),
    path("admin/", admin.site.urls),
]
