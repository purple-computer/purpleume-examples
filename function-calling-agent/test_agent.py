"""Tests without network or keys: python -m unittest (or pytest).

The language model and the speech server are replaced by httpx.MockTransport,
and the room by small fakes."""

from __future__ import annotations

import array
import asyncio
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from datetime import date, timedelta
from http.server import ThreadingHTTPServer

import httpx
from purpleume import decode_token

import agent
import server
from llm import OpenAICompatible, to_wav
from shop import TOOLS, FunctionError, Functions, Shop

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
TODAY = date(2026, 12, 9)

ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_API_KEY": "llm-key",
    "OPENAI_STT_MODEL": "whisper",
    "OPENAI_CHAT_MODEL": "chat",
    "OPENAI_TTS_MODEL": "kokoro",
    "OPENAI_TTS_VOICE": "af_heart",
}


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 24000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 24000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class UtterancesTest(unittest.TestCase):
    def test_one_utterance(self):
        u = agent.Utterances(24000, 500)
        events = [e for e in (u.feed(c) for c in chunks(silence(1) + tone(1.5) + silence(1.5))) if e is not None]
        self.assertEqual(events[0], "start")
        self.assertEqual(len(events), 2)
        self.assertGreater(len(events[1]) / 2 / 24000, 1.5)


class ConfigTest(unittest.TestCase):
    def test_complete_and_missing(self):
        c = agent.Config.from_env(ENV)
        self.assertEqual(c.llm.chat_model, "chat")
        self.assertNotIn("llm-key", repr(c.llm))
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})


class ShopTest(unittest.TestCase):
    def setUp(self):
        self.f = Functions(Shop(TODAY), "cus_1001")
        self.f.turn = 1

    def test_tools_never_take_a_customer(self):
        for tool in TOOLS:
            self.assertNotIn("customer", json.dumps(tool["function"]["parameters"]))

    def test_own_order_only(self):
        self.assertEqual(self.f.call("lookup_order", {"order_id": "a-1001"})["status"], "shipped")
        with self.assertRaises(FunctionError) as e:
            self.f.call("lookup_order", {"order_id": "A-2001"})  # another customer's order
        self.assertEqual(e.exception.code, "order_not_found")
        with self.assertRaises(FunctionError) as e:
            self.f.call("lookup_order", {"order_id": "1001; drop"})
        self.assertEqual(e.exception.code, "invalid_order_id")

    def test_slots(self):
        self.assertEqual(self.f.call("list_slots", {})["slots"][0], "2026-12-10T10:00")
        self.assertNotIn("2026-12-11T14:00", self.f.call("list_slots", {"day": "2026-12-11"})["slots"])  # taken

    def test_the_dates_count_from_today(self):
        slots = Functions(Shop(), "cus_1001").call("list_slots", {})["slots"]
        self.assertEqual(len(slots), 5)
        self.assertEqual(slots[0][:10], (date.today() + timedelta(days=1)).isoformat())

    def test_booking_needs_a_yes_in_a_later_turn(self):
        self.assertEqual(self.f.call("book_slot", {"slot_id": "2026-12-10T14:00"})["status"], "needs_confirmation")
        with self.assertRaises(FunctionError) as e:
            self.f.call("confirm_booking", {})  # in the same turn
        self.assertEqual(e.exception.code, "not_confirmed")
        self.assertIsNone(self.f.shop.slots["2026-12-10T14:00"])
        self.f.turn = 2
        self.assertEqual(self.f.call("confirm_booking", {}), {"status": "booked", "slot": "2026-12-10T14:00"})
        self.assertEqual(self.f.shop.slots["2026-12-10T14:00"], "cus_1001")
        with self.assertRaises(FunctionError):
            self.f.call("confirm_booking", {})  # nothing proposed any more

    def test_taken_and_unknown(self):
        for slot, code in (("2026-12-11T14:00", "slot_taken"), ("2026-12-12T08:00", "unknown_slot")):
            with self.assertRaises(FunctionError) as e:
                self.f.call("book_slot", {"slot_id": slot})
            self.assertEqual(e.exception.code, code)
        with self.assertRaises(FunctionError):
            self.f.call("delete_everything", {})

    def test_recent_starts_with_the_user(self):
        history = [{"role": "user"}, {"role": "assistant"}, {"role": "tool"}] * 15
        self.assertEqual(agent.recent(history)[0]["role"], "user")


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))


class FakeVoice:
    def __init__(self):
        self.pushed = []

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass

    def clear(self):
        return 0.0


def tool_call(name, args, n=1):
    return {"role": "assistant", "content": None, "tool_calls": [
        {"id": "call_%s_%d" % (name, n), "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}


class Script:
    """A made-up model: answers the chat requests in order, and keeps them."""

    def __init__(self, *messages):
        self.messages, self.requests = list(messages), []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": "hello"})
        if request.url.path == "/v1/audio/speech":
            return httpx.Response(200, content=to_wav(tone(0.3, 22050), 22050))
        self.requests.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": self.messages.pop(0)}]})


class RespondTest(unittest.TestCase):
    def make(self, script):
        config = agent.Config.from_env(ENV)
        room = FakeRoom()
        room.name = "support-1"
        llm = OpenAICompatible(config.llm, transport=httpx.MockTransport(script))
        return agent.Agent(room, FakeVoice(), config, Functions(Shop(TODAY), "cus_1001"), llm=llm), room  # type: ignore[arg-type]

    def test_order_lookup(self):
        script = Script(tool_call("lookup_order", {"order_id": "A-1001"}),
                        {"role": "assistant", "content": "Your walnut desk is on its way and arrives on December eleventh."})
        a, room = self.make(script)

        async def go():
            await a._converse(tone(1), "customer-1001-abcdef")
            await a.close()

        asyncio.run(go())
        first, second = script.requests
        self.assertEqual(first["tools"], TOOLS)
        self.assertEqual(first["messages"][0]["role"], "system")
        self.assertIn(date.today().isoformat(), first["messages"][0]["content"])
        self.assertEqual(second["messages"][-1]["role"], "tool")
        self.assertEqual(json.loads(second["messages"][-1]["content"])["status"], "shipped")
        cards = [body for topic, body in room.sent if topic == "result"]
        self.assertEqual(cards, [{"kind": "order", "order_id": "A-1001", "item": "Walnut desk", "status": "shipped", "delivery": "2026-12-11"}])
        said = [body["text"] for topic, body in room.sent if topic == "transcript"]
        self.assertEqual(said, ["hello", "Your walnut desk is on its way and arrives on December eleventh."])

    def test_book_then_confirm_in_the_next_turn(self):
        script = Script(tool_call("book_slot", {"slot_id": "2026-12-10T10:00"}),
                        {"role": "assistant", "content": "December tenth at ten. Shall I book it?"},
                        tool_call("confirm_booking", {}, 2),
                        {"role": "assistant", "content": "Booked."})
        a, room = self.make(script)

        async def go():
            await a.respond("Book the tenth at ten")
            await a.respond("Yes please")
            await a.close()

        asyncio.run(go())
        self.assertEqual(a.functions.shop.slots["2026-12-10T10:00"], "cus_1001")

    def test_confirm_in_the_same_turn_is_refused(self):
        script = Script(tool_call("book_slot", {"slot_id": "2026-12-10T10:00"}),
                        tool_call("confirm_booking", {}, 2),
                        {"role": "assistant", "content": "Shall I book December tenth at ten?"})
        a, _ = self.make(script)
        answer, cards = asyncio.run(a.respond("Book the tenth at ten"))
        self.assertIsNone(a.functions.shop.slots["2026-12-10T10:00"])
        self.assertEqual(json.loads(script.requests[2]["messages"][-1]["content"])["error"], "not_confirmed")
        self.assertEqual(cards, [{"kind": "booking", "slot": "2026-12-10T10:00", "status": "needs_confirmation"}])

    def test_two_failures_hand_off(self):
        script = Script(tool_call("lookup_order", {"order_id": "A-9999"}),
                        tool_call("lookup_order", {"order_id": "A-9998"}, 2))
        a, room = self.make(script)

        async def go():
            await a._converse(tone(1), "customer-1001-abcdef")
            await a.close()

        asyncio.run(go())
        self.assertTrue(a.handed_off)
        self.assertIn(("handoff", {"reason": "agent"}), room.sent)
        self.assertEqual([body["text"] for topic, body in room.sent if topic == "transcript"][-1], agent.HANDOFF)

    def test_asked_for_a_person(self):
        a, _ = self.make(Script(tool_call("transfer_to_person", {})))
        answer, _ = asyncio.run(a.respond("Can I talk to a person?"))
        self.assertEqual((answer, a.handed_off), (agent.HANDOFF, True))

    def test_bad_arguments_are_a_failure_not_a_crash(self):
        bad = tool_call("lookup_order", {})
        bad["tool_calls"][0]["function"]["arguments"] = "{not json"
        a, _ = self.make(Script(bad, {"role": "assistant", "content": "Which order?"}))
        self.assertEqual(asyncio.run(a.respond("my order"))[0], "Which order?")


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "support-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("support-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_customer_token(agent.AccessToken(SECRET), "support-1", "customer-1001-abcdef")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)
        with self.assertRaises(server.Refused) as e:
            server.check_passcode("short", "short")
        self.assertEqual(e.exception.status, 503)


class FakeCalls:
    def __init__(self, limit=1):
        self.started, self.limit = [], limit

    def start(self, customer_id):
        if len(self.started) >= self.limit:
            raise server.Refused(503, "Every agent is busy. Try again in a minute.")
        self.started.append(customer_id)
        return "support-%d" % len(self.started)

    def active(self, room):
        return room == "support-1"


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.config = agent.Config.from_env(ENV)
        self.calls = FakeCalls()
        handler = server.make_handler(PASSCODE, self.config, None, self.calls)  # type: ignore[arg-type]
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def call(self, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read()

    def test_health_and_page(self):
        self.assertEqual(self.call("/healthz")[0], 200)
        status, page = self.call("/")
        self.assertEqual(status, 200)
        self.assertIn(b"@purpleume/rtc", page)

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong"})[0], 401)
        status, body = self.call("/api/token", {"passcode": PASSCODE, "customer": "cus_2002"})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"]), ("support-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("support-1", body["identity"]))
        # The customer comes from the server's sign-in, never from the request body.
        self.assertEqual(self.calls.started, ["cus_1001"])
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "support-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "support-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "support-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "support-1", "identity": "agent"})[0], 404)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set OPENAI_CHAT_MODEL", None)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            base = "http://127.0.0.1:%d" % httpd.server_address[1]
            with urllib.request.urlopen(base + "/healthz") as res:
                self.assertEqual(res.status, 200)
            req = urllib.request.Request(base + "/api/token", data=json.dumps({"passcode": PASSCODE}).encode())
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(req)
            e.exception.close()
            self.assertEqual(e.exception.code, 503)
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
