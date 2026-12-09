from django.contrib import admin
from django.urls import path

from interviews import views

urlpatterns = [
    path("healthz", views.healthz),
    path("", views.home, name="home"),
    path("sign-in", views.sign_in, name="sign-in"),
    path("sign-out", views.sign_out, name="sign-out"),
    path("interviews", views.schedule, name="schedule"),
    path("interview/<slug:interview_id>/", views.interviewer_page, name="interviewer"),
    path("interview/<slug:interview_id>/summary/", views.summary, name="summary"),
    path("i/<slug:interview_id>/", views.candidate_page, name="candidate"),
    path("api/interviews/<slug:interview_id>", views.status, name="status"),
    path("api/interviews/<slug:interview_id>/token", views.token, name="token"),
    path("api/interviews/<slug:interview_id>/consent", views.consent, name="consent"),
    path("api/interviews/<slug:interview_id>/scorecard", views.scorecard, name="scorecard"),
    path("api/interviews/<slug:interview_id>/record", views.record, name="record"),
    path("api/interviews/<slug:interview_id>/remove", views.remove, name="remove"),
    # The recorder's report and purpleUMe's webhook: no CSRF token, a secret instead.
    path("api/recordings", views.recordings, name="recordings"),
    path("api/webhooks/purpleume", views.purpleume_webhook, name="webhook"),
    path("admin/", admin.site.urls),
]
