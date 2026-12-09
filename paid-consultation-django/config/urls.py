from django.contrib import admin
from django.urls import path

from consultations import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("consultant", views.consultant_page),
    path("booking/<uuid:booking_id>", views.client_booking_page),
    path("consultant/booking/<uuid:booking_id>", views.consultant_booking_page),
    path("api/slots", views.slots),
    path("api/bookings", views.book),
    path("api/bookings/<uuid:booking_id>", views.booking_status),
    path("api/bookings/<uuid:booking_id>/token", views.booking_token),
    path("api/consultant/session", views.consultant_session),
    path("api/consultant/slots", views.consultant_slots),
    path("api/consultant/slots/<uuid:slot_id>", views.consultant_slot),
    path("api/cron/close-rooms", views.cron_close_rooms),
    path("api/webhooks/stripe", views.stripe_webhook),
    path("admin/", admin.site.urls),
]
