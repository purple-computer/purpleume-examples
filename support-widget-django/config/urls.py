from django.contrib import admin
from django.urls import include, path

from support import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.demo, name="demo"),
    path("agent/", views.agent_console, name="agent"),
    # The widget's views, called from the customer's site.
    path("api/visitor/call/", views.visitor_call),
    path("api/visitor/wait/", views.visitor_wait),
    path("api/visitor/end/", views.visitor_end),
    # The console's views, called from /agent/ with the session cookie.
    path("api/agent/queue/", views.agent_queue),
    path("api/agent/accept/", views.agent_accept),
    path("api/agent/token/", views.agent_token),
    path("api/agent/end/", views.agent_end),
    path("accounts/", include("django.contrib.auth.urls")),
    path("admin/", admin.site.urls),
]
