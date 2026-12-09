from django.contrib import admin
from django.urls import path

from classes import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("api/teacher", views.teacher),
    path("api/join", views.join),
    path("api/me", views.me),
    path("api/token", views.token),
    path("api/speak", views.speak),
    path("api/end", views.end),
    path("api/leave", views.leave),
    path("admin/", admin.site.urls),
]
