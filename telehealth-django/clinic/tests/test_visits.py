import pytest
from django.contrib.auth.models import User
from django.test import Client as HttpClient
from purpleume import NotFoundError, decode_token

from clinic import calls
from clinic.models import Appointment

from .conftest import make_clinician, signed_in

pytestmark = pytest.mark.django_db


def patient_url(appointment, path):
    return f"/api/visit/{appointment.patient_key}/{path}/"


def claims(response):
    assert response.status_code == 200, response.content
    return decode_token(response.json()["token"]).claims


def admitted(appointment, clinician):
    HttpClient().post(patient_url(appointment, "check-in"))
    signed_in(clinician).post(f"/appointments/{appointment.pk}/admit/")
    appointment.refresh_from_db()
    return appointment


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_room_and_key_are_new_for_each_appointment(appointment, clinician):
    other = Appointment.objects.create(patient_name="Ken", clinician=clinician, starts_at=appointment.starts_at)
    assert appointment.room.startswith("visit-") and appointment.room != other.room
    assert len(appointment.patient_key) >= 32 and appointment.patient_key != other.patient_key


def test_the_patient_page_needs_the_right_key(client, appointment):
    assert client.get(f"/visit/{appointment.patient_key}/").status_code == 200
    assert client.get("/visit/not-the-key/").status_code == 404
    assert client.post("/api/visit/not-the-key/token/").status_code == 404


def test_no_patient_token_before_admit(client, appointment):
    assert client.post(patient_url(appointment, "token")).status_code == 403
    assert client.post(patient_url(appointment, "check-in")).json() == {"status": "waiting"}
    assert client.get(patient_url(appointment, "status")).json() == {"status": "waiting"}
    assert client.post(patient_url(appointment, "token")).status_code == 403


def test_admit_then_both_get_tokens_for_the_same_room(client, appointment, clinician):
    client.post(patient_url(appointment, "check-in"))
    res = signed_in(clinician).post(f"/appointments/{appointment.pk}/admit/")
    assert res.status_code == 302 and res["Location"] == f"/appointments/{appointment.pk}/"
    patient = claims(client.post(patient_url(appointment, "token")))
    doctor = claims(signed_in(clinician).post(f"/api/appointments/{appointment.pk}/token/"))
    assert patient["room"] == doctor["room"] == appointment.room
    assert patient["sub"] == f"patient-{appointment.pk}" and patient["name"] == "Mina Sato"
    assert doctor["sub"] == f"clinician-{clinician.pk}" and doctor["name"] == "Aki Ito"
    assert patient["grants"] == calls.GRANTS.to_dict()
    assert patient["exp"] - patient["iat"] == calls.TOKEN_TTL


def test_only_a_waiting_patient_can_be_admitted(appointment, clinician):
    assert signed_in(clinician).post(f"/appointments/{appointment.pk}/admit/").status_code == 409
    appointment.refresh_from_db()
    assert appointment.status == "scheduled"


def test_end_closes_the_room_and_stops_tokens(client, appointment, clinician, purpleume_rest):
    admitted(appointment, clinician)
    res = signed_in(clinician).post(f"/appointments/{appointment.pk}/end/")
    assert res.status_code == 302
    assert purpleume_rest.closed == [appointment.room]
    appointment.refresh_from_db()
    assert appointment.status == "finished" and appointment.ended_at
    assert client.post(patient_url(appointment, "token")).status_code == 403
    assert signed_in(clinician).post(f"/api/appointments/{appointment.pk}/token/").status_code == 404
    assert client.post(patient_url(appointment, "check-in")).status_code == 409


def test_ending_a_visit_nobody_joined_is_fine(appointment, clinician, purpleume_rest):
    purpleume_rest.fail = NotFoundError("no such room", code="not_found")
    assert signed_in(clinician).post(f"/appointments/{appointment.pk}/end/").status_code == 302
    appointment.refresh_from_db()
    assert appointment.status == "finished"


def test_the_lobby_needs_a_signed_in_clinician(client, appointment):
    assert client.get("/")["Location"].startswith("/accounts/login/")
    someone = User.objects.create_user("eve", password="pw-not-used-1")
    assert signed_in(someone).get("/").status_code == 403
    assert signed_in(someone).post(f"/api/appointments/{appointment.pk}/token/").status_code == 403
    assert client.post(f"/api/appointments/{appointment.pk}/token/").status_code == 401


def test_the_lobby_lists_waiting_patients(client, appointment, clinician):
    client.post(patient_url(appointment, "check-in"))
    page = signed_in(clinician).get("/lobby/list/")
    assert b"Mina Sato" in page.content and b"Admit" in page.content


def test_another_clinicians_appointment_is_404(client, appointment):
    other = make_clinician("dr-other")
    client.post(patient_url(appointment, "check-in"))
    as_other = signed_in(other)
    assert b"Mina Sato" not in as_other.get("/lobby/list/").content
    assert as_other.post(f"/appointments/{appointment.pk}/admit/").status_code == 404
    assert as_other.post(f"/appointments/{appointment.pk}/end/").status_code == 404
    assert as_other.post(f"/api/appointments/{appointment.pk}/token/").status_code == 404
    assert as_other.get(f"/appointments/{appointment.pk}/").status_code == 404


def test_csrf_is_enforced(appointment, clinician):
    client = HttpClient(enforce_csrf_checks=True)
    page = client.get(f"/visit/{appointment.patient_key}/")
    csrf = page.cookies["csrftoken"].value
    assert client.post(patient_url(appointment, "check-in")).status_code == 403
    assert client.post(patient_url(appointment, "check-in"), HTTP_X_CSRFTOKEN=csrf).status_code == 200
    doctor = signed_in(clinician, csrf=True)
    assert doctor.post(f"/appointments/{appointment.pk}/admit/").status_code == 403


def test_get_is_refused_for_tokens(client, appointment):
    assert client.get(patient_url(appointment, "token")).status_code == 405


def test_without_the_secret_the_view_says_so(appointment, clinician, settings):
    admitted(appointment, clinician)
    settings.PURPLEUME_API_SECRET = ""
    res = HttpClient(raise_request_exception=False).post(patient_url(appointment, "token"))
    assert res.status_code == 500
