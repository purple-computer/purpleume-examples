"""Tests without network or keys: python -m unittest (or pytest).

The speech and language model server is replaced by httpx.MockTransport, and
the room by a small fake."""

from __future__ import annotations

import array
import asyncio
import datetime
import io
import json
import math
import threading
import unittest
import urllib.request
import wave
from http.server import ThreadingHTTPServer

import httpx
from purpleume import decode_token, rtc

import receptionist
import server
from llm import OpenAICompatible
from voice import send

SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_STT_MODEL": "whisper",
    "OPENAI_CHAT_MODEL": "chat",
    "OPENAI_TTS_MODEL": "tts",
    "OPENAI_TTS_VOICE": "alloy",
    "ROOM_PASSCODE": "caller passcode 1",
    "STAFF_PASSCODE": "staff passcode 12",
}
CALLER = "caller-abc123"
NOON = datetime.datetime(2026, 12, 9, 12, 0, tzinfo=datetime.timezone.utc)
NIGHT = datetime.datetime(2026, 12, 9, 22, 0, tzinfo=datetime.timezone.utc)


def wav(seconds: float = 0.1, rate: int = 24000) -> bytes:
    pcm = array.array("h", (int(4000 * math.sin(i / 10)) for i in range(int(seconds * rate)))).tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def tool_call(team, reason="cannot sign in", arguments=None):
    args = arguments if arguments is not None else json.dumps({"team": team, "reason": reason})
    return {"role": "assistant", "content": None,
            "tool_calls": [{"id": "1", "type": "function", "function": {"name": "route_call", "arguments": args}}]}


class FakeRoom:
    state = "connected"

    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload), list(to) if to else None))

    def on(self, topic):
        return [(body, to) for t, body, to in self.sent if t == topic]


class FakeVoice:
    async def push(self, pcm):
        pass

    async def drain(self):
        pass


def fake_server(log, answers):
    answers = list(answers)

    def handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/audio/transcriptions"):
            return httpx.Response(200, json={"text": "I can't sign in to my account."})
        if path.endswith("/chat/completions"):
            log.append(json.loads(request.content))
            return httpx.Response(200, json={"choices": [{"message": answers.pop(0)}]})
        if path.endswith("/audio/speech"):
            return httpx.Response(200, content=wav(), headers={"content-type": "audio/wav"})
        return httpx.Response(404)
    return httpx.MockTransport(handle)


class RoutingTest(unittest.TestCase):
    def test_route_call_is_checked(self):
        self.assertEqual(receptionist.route_call(tool_call("billing", "refund")), {"team": "billing", "reason": "refund"})
        self.assertEqual(receptionist.route_call(tool_call("legal"))["team"], "human")
        self.assertEqual(receptionist.route_call(tool_call(None, arguments="not json")),
                         {"team": "human", "reason": "no reason given"})
        self.assertIsNone(receptionist.route_call({"content": "What is your account?"}))

    def test_hours(self):
        hours = server.parse_hours("sales:9-17, support:0-24")
        self.assertEqual(server.open_teams(hours, NOON), ["sales", "support"])
        self.assertEqual(server.open_teams(hours, NIGHT), ["support"])
        for bad in ("sales:9", "legal:0-24", "sales:17-9", "sales:0-25"):
            with self.assertRaises(ValueError):
                server.parse_hours(bad)


class ReceptionistTest(unittest.IsolatedAsyncioTestCase):
    def make(self, answers, route=None):
        self.log, self.routed = [], []
        self.room = FakeRoom()
        config = receptionist.Config.from_env(ENV)

        def router(team, reason):
            self.routed.append((team, reason))
            return route
        llm = OpenAICompatible(config.llm, transport=fake_server(self.log, answers))
        return receptionist.Receptionist(self.room, FakeVoice(), config, CALLER, router, llm=llm)

    async def test_a_question_then_a_route(self):
        route = receptionist.Route("support", "support-1", "the-token")
        r = self.make([{"role": "assistant", "content": "Which account is it?"}, tool_call("support")], route)
        await r.turn(b"\x00" * 4800)
        self.assertFalse(r.done)
        self.assertEqual(self.log[0]["tools"][0]["function"]["name"], "route_call")
        self.assertEqual(self.log[0]["messages"][1], {"role": "assistant", "content": receptionist.GREETING})
        await r.turn(b"\x00" * 4800)
        self.assertEqual(self.routed, [("support", "cannot sign in")])
        self.assertEqual(r.routed, route)
        # The room and the token go to the caller only.
        self.assertEqual(self.room.on("reception.route"), [({"team": "support", "room": "support-1", "token": "the-token"}, [CALLER])])
        captions = [b["text"] for b, _ in self.room.on("transcript")]
        self.assertEqual(captions[-1], "Thank you. I'm putting you through to our support team now.")
        await r.close()

    async def test_no_team_open(self):
        r = self.make([tool_call("sales")], None)
        await r.turn(b"\x00" * 4800)
        self.assertTrue(r.closed)
        self.assertEqual(self.room.on("reception.closed"), [({"reason": "cannot sign in"}, [CALLER])])
        self.assertEqual(self.room.on("reception.route"), [])
        await r.close()

    async def test_a_person_after_too_many_turns(self):
        r = self.make([{"role": "assistant", "content": "Could you say more?"}] * receptionist.MAX_TURNS,
                      receptionist.Route("sales", "sales-1", "t"))
        for _ in range(receptionist.MAX_TURNS):
            await r.turn(b"\x00" * 4800)
        self.assertEqual(self.routed[0][0], "human")
        await r.close()


class DeskTest(unittest.TestCase):
    def make(self, now=NOON):
        config = receptionist.Config.from_env(ENV)
        return server.Desk(None, config, server.parse_hours("sales:9-17,support:0-24,billing:9-17"), 4, "e2e-", clock=lambda: now)

    def test_the_server_decides(self):
        desk = self.make(NIGHT)
        route = desk.route(CALLER, "sales", "a demo")  # sales is closed at night
        self.assertEqual(route.team, "support")
        self.assertTrue(route.room.startswith("e2e-support-"))
        claims = decode_token(route.token).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), (route.room, CALLER, "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})
        self.assertEqual(self.make(NOON).route(CALLER, "human", "x").team, "sales")
        closed = server.Desk(None, receptionist.Config.from_env(ENV), server.parse_hours("sales:9-17"), 4, "", clock=lambda: NIGHT)
        self.assertIsNone(closed.route(CALLER, "sales", "x"))

    def test_queue_pick_up_and_renewal(self):
        desk = self.make()
        route = desk.route(CALLER, "billing", "refund")
        (call,) = desk.queue()["calls"]
        self.assertEqual((call["team"], call["caller"], call["reason"], call["picked_by"]), ("billing", CALLER, "refund", None))
        staff = desk.pick_up(call["id"], "Dana")
        claims = decode_token(staff["token"]).claims
        self.assertEqual((claims["room"], claims["name"]), (route.room, "Dana"))
        self.assertTrue(claims["sub"].startswith("staff-"))
        with self.assertRaisesRegex(server.Refused, "picked it up"):
            desk.pick_up(call["id"], "Eve")
        self.assertEqual(decode_token(desk.caller_token(route.room, CALLER)).claims["sub"], CALLER)
        with self.assertRaisesRegex(server.Refused, "ended"):
            desk.caller_token(route.room, "caller-other")

    def test_messages_only_from_callers(self):
        desk = self.make()
        with self.assertRaisesRegex(server.Refused, "Call first"):
            desk.leave_message(CALLER, "hello")


class AppTest(unittest.TestCase):
    def test_passcodes(self):
        app = server.App(ENV, None, "Set PURPLEUME_API_SECRET")
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            app.call({"passcode": ENV["STAFF_PASSCODE"]})
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            app.queue({"passcode": ENV["ROOM_PASSCODE"]})
        with self.assertRaisesRegex(server.Refused, "Set PURPLEUME_API_SECRET"):
            app.queue({"passcode": ENV["STAFF_PASSCODE"]})

    def test_receptionist_grants(self):
        claims = decode_token(receptionist.mint_token(receptionist.AccessToken(SECRET), "lobby-1")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_http(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(server.App(ENV, None, "x")))
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % httpd.server_address[1]
        try:
            with urllib.request.urlopen(base + "/healthz", timeout=5) as res:
                self.assertEqual(res.status, 200)
            with urllib.request.urlopen(base + "/staff", timeout=5) as res:
                self.assertIn(b"/staff.js", res.read())
        finally:
            httpd.shutdown()
            httpd.server_close()


class SendTest(unittest.IsolatedAsyncioTestCase):
    async def test_gives_up_on_other_errors(self):
        class Room:
            state = "connected"

            async def send_message(self, *a, **k):
                raise rtc.RTCError("rate_limited", "slow down")
        self.assertFalse(await send(Room(), "{}", "x"))


if __name__ == "__main__":
    unittest.main()
