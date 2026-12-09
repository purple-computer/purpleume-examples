import pytest
from purpleume import decode_token

from support.models import SupportCall

from .conftest import SITE, Widget, agent, agent_post

pytestmark = pytest.mark.django_db


def test_healthz(client):
    assert client.get("/healthz").status_code == 200


def test_the_demo_page_embeds_the_widget(client):
    assert b"support/widget.js" in client.get("/").content


def test_an_allowed_site_gets_cors_headers():
    w = Widget()
    res = w.call()
    assert res.status_code == 200
    assert res["Access-Control-Allow-Origin"] == SITE
    assert res["Vary"] == "Origin"
    assert set(w.ticket) == {"ticket", "key"}


def test_the_preflight_is_answered():
    res = Widget().http.options("/api/visitor/call/", HTTP_ORIGIN=SITE)
    assert res.status_code == 204
    assert res["Access-Control-Allow-Methods"] == "POST"


@pytest.mark.parametrize("origin", ["https://evil.example", None])
def test_other_sites_are_refused(origin):
    w = Widget(origin=origin)
    res = w.call()
    assert res.status_code == 403
    assert "Access-Control-Allow-Origin" not in res
    assert not SupportCall.objects.exists()


def test_pages_of_this_server_are_allowed(settings):
    settings.ALLOWED_ORIGINS = []
    assert Widget(origin="http://testserver").call().status_code == 200


def test_name_and_page_are_cleaned():
    w = Widget()
    w.call(name="  Ada\x00Lovelace" + "x" * 80, page="https://other.example/page")
    call = SupportCall.objects.get()
    assert call.name.startswith("Ada Lovelace") and len(call.name) == 40
    assert call.page == ""
    assert call.origin == SITE


def test_the_key_is_needed():
    w = Widget()
    w.call()
    assert w.wait().json() == {"status": "waiting", "position": 1}
    stranger = Widget()
    stranger.ticket = {"ticket": w.ticket["ticket"], "key": "guessed"}
    assert stranger.wait().status_code == 404
    assert SupportCall.objects.get().key_hash != w.ticket["key"]


def test_the_visitor_gets_a_token_after_an_agent_answers():
    w = Widget()
    w.call()
    _, console = agent()
    agent_post(console, "accept", {"id": w.ticket["ticket"]})
    res = w.wait().json()
    assert res["status"] == "accepted" and res["agentName"] == "Sam"
    claims = decode_token(res["token"]).claims
    assert claims["room"] == f"support-{w.ticket['ticket']}"
    assert claims["sub"] == f"visitor-{w.ticket['ticket']}"
    assert claims["name"] == "Ada"
    assert claims["grants"]["sources"] == ["camera", "microphone"]


def test_cancel_while_waiting_leaves_the_queue(purpleume_rest):
    w = Widget()
    w.call()
    assert w.end().json() == {"status": "ended"}
    assert w.wait().json() == {"status": "ended"}
    assert purpleume_rest.closed == []


def test_hanging_up_an_answered_call_closes_the_room(purpleume_rest):
    w = Widget()
    w.call()
    _, console = agent()
    agent_post(console, "accept", {"id": w.ticket["ticket"]})
    w.end()
    assert purpleume_rest.closed == [f"support-{w.ticket['ticket']}"]


def test_calls_per_address_are_limited():
    codes = [Widget(ip="198.51.100.3").call().status_code for _ in range(6)]
    assert codes == [200] * 5 + [429]


def test_the_queue_has_a_limit(monkeypatch):
    from support import tickets

    monkeypatch.setattr(tickets, "MAX_WAITING", 2)
    codes = [Widget(ip=f"198.51.100.{i}").call().status_code for i in range(3)]
    assert codes == [200, 200, 503]


def test_without_the_secret_the_view_says_so(settings):
    w = Widget()
    w.call()
    _, console = agent()
    settings.PURPLEUME_API_SECRET = ""
    res = agent_post(console, "accept", {"id": w.ticket["ticket"]})
    assert res.status_code == 500 and "PURPLEUME_API_SECRET" in res.json()["error"]
