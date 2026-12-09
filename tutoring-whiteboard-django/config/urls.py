from django.contrib import admin
from django.urls import include, path

from lessons import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("lessons/<slug:room>/", views.lesson_page, name="lesson"),
    path("join/<str:link>/", views.join_page, name="join"),
    path("api/lessons/<slug:room>/token/", views.token, name="token"),
    path("accounts/", include("django.contrib.auth.urls")),
    path("admin/", admin.site.urls),
]
