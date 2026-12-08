from django.contrib import admin
from django.urls import include, path

from rooms import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("rooms/<slug:slug>/", views.room_page, name="room"),
    path("api/rooms/<slug:slug>/token/", views.token, name="token"),
    path("accounts/", include("django.contrib.auth.urls")),
    path("admin/", admin.site.urls),
]
