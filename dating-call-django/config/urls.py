from django.contrib import admin
from django.urls import path

from calls import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("signin/", views.sign_in, name="signin"),
    path("signout/", views.sign_out, name="signout"),
    path("api/call/", views.current_call),
    path("api/calls/", views.start_call),
    path("api/calls/<str:call_id>/accept/", views.accept_call),
    path("api/calls/<str:call_id>/end/", views.end_call),
    path("api/calls/<str:call_id>/token/", views.call_token),
    path("api/calls/<str:call_id>/report/", views.report),
    path("webhooks/purpleume/", views.purpleume_webhook),
    path("admin/", admin.site.urls),
]
