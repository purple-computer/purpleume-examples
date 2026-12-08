from django.contrib import admin
from django.urls import path

from webhooks import views

urlpatterns = [
    path("webhooks/purpleume", views.purpleume_webhook),
    path("healthz", views.healthz),
    path("admin/", admin.site.urls),
]
