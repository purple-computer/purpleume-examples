from django.contrib import admin
from django.urls import path

from stage import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.watch_page, name="watch"),
    path("host", views.host_page, name="host"),
    path("api/join", views.join),
    path("api/token", views.token),
    path("api/me", views.me),
    path("api/hand", views.hand),
    path("api/leave-stage", views.leave_stage),
    path("api/host/sign-in", views.host_sign_in),
    path("api/host/sign-out", views.host_sign_out),
    path("api/host/stage", views.host_stage),
    path("api/host/bring", views.host_bring),
    path("api/host/send-back", views.host_send_back),
    path("api/host/token", views.host_token),
    path("api/host/whip", views.host_whip),
    path("admin/", admin.site.urls),
]
