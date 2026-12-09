from datetime import timedelta

import pytest
from django.test import Client as HttpClient
from django.utils import timezone
from purpleume import NotFoundError, decode_token

from support.models import SupportCall

from .conftest import Widget, agent, agent_post

pytestmark = pytest.mark.django_db


def waiting_visitor(**kwargs):
    w = Widget(**kwargs)
    w.call()
    return w


def test_the_console_needs_a_signed_in_agent(client):
    assert client.get("/agent/").status_code == 302
    assert client.get("/api/agent/queue/").status_code == 401
    _, not_staff = agent("eve", staff=False)
    assert not_staff.get("/api/agent/queue/").status_code == 403
    assert not_staff.get("/agent/").status_code == 302
    _, console = agent()
    assert console.get("/agent/").status_code == 200


def test_the_queue_lists_waiting_visitors_oldest_first():
    first, second = waiting_visitor(ip="198.51.100.1"), waiting_visitor(ip="198.51.100.2")
    _, console = agent()
    ids = [v["id"] for v in console.get("/api/agent/queue/").json()["waiting"]]
    assert ids == [first.ticket["ticket"], second.ticket["ticket"]]


def test_a_visitor_who_stops_asking_leaves_the_queue():
    w = waiting_visitor()
    SupportCall.objects.update(seen_at=timezone.now() - timedelta(seconds=31))
    _, console = agent()
    assert console.get("/api/agent/queue/").json() == {"waiting": []}
    assert agent_post(console, "accept", {"id": w.ticket["ticket"]}).status_code == 409
    assert w.wait().json() == {"status": "ended"}


def test_accept_gives_the_agent_a_token_with_screen():
    w = waiting_visitor()
    user, console = agent()
    res = agent_post(console, "accept", {"id": w.ticket["ticket"]})
    assert res.status_code == 200
    body = res.json()
    assert body["visitor"]["name"] == "Ada"
    claims = decode_token(body["token"]).claims
    assert claims["room"] == f"support-{w.ticket['ticket']}"
    assert claims["sub"] == f"agent-{user.pk}"
    assert claims["grants"] == {"publish": True, "subscribe": True, "sources": ["camera", "microphone", "screen"], "message": False}


def test_only_one_agent_gets_each_visitor():
    w = waiting_visitor()
    _, sam = agent("sam")
    _, kim = agent("kim")
    assert agent_post(sam, "accept", {"id": w.ticket["ticket"]}).status_code == 200
    assert agent_post(kim, "accept", {"id": w.ticket["ticket"]}).status_code == 409


def test_token_and_end_are_for_the_agent_who_answered(purpleume_rest):
    w = waiting_visitor()
    _, sam = agent("sam")
    _, kim = agent("kim")
    agent_post(sam, "accept", {"id": w.ticket["ticket"]})
    assert agent_post(kim, "token", {"id": w.ticket["ticket"]}).status_code == 404
    assert agent_post(kim, "end", {"id": w.ticket["ticket"]}).status_code == 404
    assert agent_post(sam, "token", {"id": w.ticket["ticket"]}).status_code == 200
    assert agent_post(sam, "end", {"id": w.ticket["ticket"]}).json() == {"status": "ended"}
    assert purpleume_rest.closed == [f"support-{w.ticket['ticket']}"]
    assert agent_post(sam, "token", {"id": w.ticket["ticket"]}).status_code == 404
    assert w.wait().json() == {"status": "ended"}


def test_closing_a_room_that_already_ended_is_fine(purpleume_rest):
    purpleume_rest.fail = NotFoundError("no such room", code="not_found")
    w = waiting_visitor()
    _, sam = agent()
    agent_post(sam, "accept", {"id": w.ticket["ticket"]})
    assert agent_post(sam, "end", {"id": w.ticket["ticket"]}).status_code == 200
    assert SupportCall.objects.get().state == "ended"


def test_bad_ids_are_refused():
    _, sam = agent()
    assert agent_post(sam, "accept", {}).status_code == 400
    assert agent_post(sam, "accept", {"id": "not-a-uuid"}).status_code == 400


def test_console_posts_need_the_csrf_token():
    w = waiting_visitor()
    user, _ = agent()
    strict = HttpClient(enforce_csrf_checks=True)
    strict.force_login(user)
    assert agent_post(strict, "accept", {"id": w.ticket["ticket"]}).status_code == 403
    strict.get("/agent/")
    token = strict.cookies["csrftoken"].value
    res = strict.post("/api/agent/accept/", data={"id": w.ticket["ticket"]}, content_type="application/json", HTTP_X_CSRFTOKEN=token)
    assert res.status_code == 200
