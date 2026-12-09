from django.contrib import admin
from django.urls import path

from readings import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("signin/", views.sign_in, name="signin"),
    path("signout/", views.sign_out, name="signout"),
    path("readings/<uuid:reading_id>/", views.reading_page, name="reading"),
    path("api/readings/", views.start_reading),
    path("api/readings/<uuid:reading_id>/", views.reading_status),
    path("api/readings/<uuid:reading_id>/token/", views.reading_token),
    path("api/readings/<uuid:reading_id>/end/", views.end_reading),
    path("api/reader/availability/", views.availability),
    path("webhooks/purpleume/", views.purpleume_webhook),
    path("admin/", admin.site.urls),
]
