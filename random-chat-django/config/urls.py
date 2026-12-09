from django.contrib import admin
from django.urls import path

from chat import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.index, name="index"),
    path("agree/", views.agree, name="agree"),
    path("api/match/", views.match),
    path("api/token/", views.token),
    path("api/leave/", views.leave),
    path("api/report/", views.report),
    path("api/webhooks/purpleume/", views.purpleume_webhook),
    path("admin/", admin.site.urls),
]
