from django.contrib import admin
from django.urls import include, path

from clinic import views

urlpatterns = [
    path("healthz", views.healthz),
    # The clinician (signed in, in the Clinicians group).
    path("", views.lobby, name="lobby"),
    path("lobby/list/", views.lobby_list, name="lobby_list"),
    path("appointments/<int:pk>/", views.visit_clinician, name="visit_clinician"),
    path("appointments/<int:pk>/admit/", views.admit, name="admit"),
    path("appointments/<int:pk>/end/", views.end, name="end"),
    path("api/appointments/<int:pk>/token/", views.clinician_token, name="clinician_token"),
    # The patient (no account: the key in the link).
    path("visit/<str:key>/", views.visit_patient, name="visit_patient"),
    path("api/visit/<str:key>/check-in/", views.check_in, name="check_in"),
    path("api/visit/<str:key>/status/", views.status, name="status"),
    path("api/visit/<str:key>/token/", views.patient_token, name="patient_token"),
    path("api/webhooks/purpleume/", views.purpleume_webhook),
    path("accounts/", include("django.contrib.auth.urls")),
    path("admin/", admin.site.urls),
]
