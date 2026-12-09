from django.contrib import admin
from django.urls import path

from meetings import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("m/<slug:code>/", views.meeting_page, name="meeting"),
    path("m/<slug:code>/join", views.join, name="join"),
    path("m/<slug:code>/token", views.token, name="token"),
    path("admin/", admin.site.urls),
]
