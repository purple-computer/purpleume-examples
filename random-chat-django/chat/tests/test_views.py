import pytest
from django.test import Client as HttpClient
from purpleume import NotFoundError, decode_token

from chat import calls
from chat.models import Ban, Report

from .conftest import visitor

pytestmark = pytest.mark.django_db


def claims(response):
    assert response.status_code == 200, response.content
    return decode_token(response.json()["token"]).claims


def pair():
    a, b = visitor("203.0.113.1"), visitor("203.0.113.2")
    assert a.post("/api/match/").json() == {"status": "waiting"}
    matched = b.post("/api/match/")
    assert matched.json()["status"] == "matched"
    return a, b, claims(matched)


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_the_rules_come_first(client):
    assert b"I am 18 or older" in client.get("/").content
    assert client.post("/api/match/").status_code == 403
    client.post("/agree/", {"adult": "yes"})
    assert b"chat.js" in client.get("/").content


def test_without_ticking_the_rules_nothing_changes(client):
    client.post("/agree/", {})
    assert client.post("/api/match/").status_code == 403


def test_both_get_a_token_for_the_same_room_only():
    a, b, b_claims = pair()
    a_claims = claims(a.post("/api/match/"))
    assert a_claims["room"] == b_claims["room"]
    assert a_claims["sub"] != b_claims["sub"]
    assert a_claims["sub"] == a.session["visitor"]
    assert b_claims["grants"] == calls.GRANTS.to_dict()
    assert b_claims["grants"]["message"] is True
    assert b_claims["exp"] - b_claims["iat"] == calls.TOKEN_TTL
    assert b_claims["moderation"] is True


def test_the_browser_cannot_choose_the_room():
    a, _, b_claims = pair()
    sneaky = a.post("/api/match/", {"room": "someone-elses-room", "identity": "admin"})
    assert claims(sneaky)["room"] == b_claims["room"]


def test_token_is_for_the_current_match_only():
    lonely = visitor()
    assert lonely.post("/api/token/").status_code == 404
    _, b, b_claims = pair()
    assert claims(b.post("/api/token/"))["room"] == b_claims["room"]


def test_get_is_refused():
    assert visitor().get("/api/match/").status_code == 405


def test_csrf_is_enforced():
    client = HttpClient(enforce_csrf_checks=True)
    page = client.get("/")
    csrf = page.cookies["csrftoken"].value
    assert client.post("/agree/", {"adult": "yes"}).status_code == 403
    client.post("/agree/", {"adult": "yes", "csrfmiddlewaretoken": csrf})
    assert client.post("/api/match/").status_code == 403
    assert client.post("/api/match/", HTTP_X_CSRFTOKEN=csrf).status_code == 200


def test_report_removes_and_bans_the_partner(purpleume_rest):
    a, b, b_claims = pair()
    assert a.post("/api/report/").status_code == 204
    assert purpleume_rest.removed == [(b_claims["room"], b.session["visitor"], True)]
    assert Ban.objects.filter(key=f"id:{b.session['visitor']}").exists()
    assert Ban.objects.filter(key="ip:203.0.113.2").exists()
    assert Report.objects.get().reported == b.session["visitor"]
    assert b.post("/api/match/").json() == {"status": "banned"}


def test_report_without_a_match_is_404(purpleume_rest):
    assert visitor().post("/api/report/").status_code == 404
    assert purpleume_rest.removed == []


def test_reporting_someone_who_already_left_still_bans_them(purpleume_rest):
    purpleume_rest.fail = NotFoundError("not in the room", code="not_found")
    a, b, _ = pair()
    assert a.post("/api/report/").status_code == 204
    assert b.post("/api/match/").status_code == 403


def test_leave_and_search_again():
    a, b, _ = pair()
    assert a.post("/api/leave/").status_code == 204
    assert a.post("/api/match/").json() == {"status": "waiting"}


def test_match_is_rate_limited():
    client = visitor()
    codes = [client.post("/api/match/").status_code for _ in range(95)]
    assert codes[0] == 200 and codes[-1] == 429


def test_without_the_secret_the_view_says_so(settings):
    settings.PURPLEUME_API_SECRET = ""
    a = visitor("203.0.113.1")
    a.post("/api/match/")
    b = HttpClient(raise_request_exception=False, REMOTE_ADDR="203.0.113.2")
    b.post("/agree/", {"adult": "yes"})
    assert b.post("/api/match/").status_code == 500


def test_ip_comes_from_the_proxy_only_when_trusted(settings, purpleume_rest):
    settings.TRUST_PROXY = True
    a = visitor("10.0.0.1")
    b = HttpClient(REMOTE_ADDR="10.0.0.1", HTTP_X_FORWARDED_FOR="198.51.100.77, 10.0.0.1")
    b.post("/agree/", {"adult": "yes"})
    a.post("/api/match/")
    b.post("/api/match/")
    a.post("/api/report/")
    assert Ban.objects.filter(key="ip:198.51.100.77").exists()
