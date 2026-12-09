"""Tests that run without a room or a model service: the utterance cutter, the
hint parser, who receives the hints, the tokens and the HTTP API.

    python -m unittest
"""

from __future__ import annotations

import array
import asyncio
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional

from purpleume import AccessToken, decode_token
from purpleume.rtc import RTCError

import coach
import server

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"


def tone(seconds: float, rate: int = coach.RATE, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def chunks(pcm: bytes, rate: int = coach.RATE) -> List[bytes]:
    size = int(rate * coach.CHUNK) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class FakeOpenAI:
    """/v1/audio/transcriptions and /v1/chat/completions."""

    def __init__(self, hint: str) -> None:
        self.heard: List[str] = []
        self.chats: List[Dict[str, Any]] = []
        self.authorization: Optional[str] = None
        self.hint = hint
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                fake.authorization = self.headers.get("authorization")
                if self.path == "/v1/audio/transcriptions":
                    self.reply(200, json.dumps({"text": fake.heard.pop(0)}).encode())
                elif self.path == "/v1/chat/completions":
                    fake.chats.append(json.loads(body))
                    self.reply(200, json.dumps({"choices": [{"message": {"role": "assistant", "content": fake.hint}}]}).encode())
                else:
                    self.reply(404, b"{}")

            def reply(self, status: int, data: bytes) -> None:
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, format: str, *args: object) -> None:
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base_url = "http://127.0.0.1:%d/v1" % self.httpd.server_address[1]

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


def env(base_url: str = "https://api.example.com/v1") -> Dict[str, str]:
    return {
        "PURPLEUME_API_SECRET": SECRET,
        "OPENAI_BASE_URL": base_url,
        "OPENAI_API_KEY": "model-key",
        "OPENAI_STT_MODEL": "whisper-test",
        "OPENAI_CHAT_MODEL": "gpt-test",
    }


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        config = coach.Config.from_env(env())
        self.assertEqual(config.base_url, "https://api.example.com/v1")
        self.assertEqual(config.prompt, coach.PROMPT)
        self.assertNotIn(SECRET, repr(config))
        self.assertNotIn("model-key", repr(config))

    def test_missing_and_wrong(self):
        for name in ("PURPLEUME_API_SECRET", "OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL"):
            broken = env()
            del broken[name]
            with self.assertRaisesRegex(ValueError, name):
                coach.Config.from_env(broken)
        with self.assertRaisesRegex(ValueError, "complete"):
            coach.Config.from_env(dict(env(), PURPLEUME_API_SECRET="pum_sk_short"))
        with self.assertRaisesRegex(ValueError, "https://"):
            coach.Config.from_env(dict(env(), OPENAI_BASE_URL="api.example.com"))
        with self.assertRaisesRegex(ValueError, "AGENT_VAD_LEVEL"):
            coach.Config.from_env(dict(env(), AGENT_VAD_LEVEL="0"))


class UtterancesTest(unittest.TestCase):
    def feed(self, pcm: bytes) -> List[bytes]:
        cutter = coach.Utterances(coach.RATE, 500)
        return [out for out in (cutter.feed(c) for c in chunks(pcm)) if out is not None]

    def test_speech_between_silences(self):
        out = self.feed(tone(0.5, level=0) + tone(1.0) + tone(1.0, level=0))
        self.assertEqual(len(out), 1)
        seconds = len(out[0]) / 2 / coach.RATE
        self.assertTrue(1.0 < seconds < 1.8, seconds)  # the speech, a little before it and a little after

    def test_a_click_is_dropped(self):
        self.assertEqual(self.feed(tone(0.5, level=0) + tone(0.08) + tone(1.0, level=0)), [b""])

    def test_a_long_speech_is_cut(self):
        out = self.feed(tone(coach.Utterances.LONGEST + 2.0) + tone(1.0, level=0))
        self.assertEqual(len(out), 2)


class ParseHintTest(unittest.TestCase):
    def test_json_and_fenced_json(self):
        self.assertEqual(coach.parse_hint('{"hint": "Ask about the budget", "kind": "question"}'),
                         {"hint": "Ask about the budget", "kind": "question"})
        self.assertEqual(coach.parse_hint('```json\n{"hint": "Offer a trial", "kind": "next_step"}\n```'),
                         {"hint": "Offer a trial", "kind": "next_step"})

    def test_no_hint(self):
        for content in ('{"hint": ""}', "", "Sorry, no.", "[1, 2]", '{"hint": '):
            self.assertIsNone(coach.parse_hint(content), content)

    def test_unknown_kind_and_long_hint(self):
        hint = coach.parse_hint(json.dumps({"hint": "x" * 500, "kind": "shout"}))
        self.assertEqual(hint, {"hint": "x" * 300, "kind": "question"})


class FakeRoom:
    """Records messages; the first ``failures`` sends fail as they do while
    the message connection is still opening."""

    def __init__(self, failures: int = 0) -> None:
        self.sent: List[Dict[str, Any]] = []
        self.failures = failures

    async def send_message(self, payload: str, *, topic: str = "", to: Any = None) -> None:
        if self.failures:
            self.failures -= 1
            raise RTCError("not_connected", "messages are not open yet")
        self.sent.append({"payload": json.loads(payload), "topic": topic, "to": list(to) if to is not None else None})


class CoachTest(unittest.TestCase):
    def setUp(self):
        self.fake = FakeOpenAI('{"hint": "Ask what budget they have in mind", "kind": "question"}')
        self.config = coach.Config.from_env(env(self.fake.base_url))

    def tearDown(self):
        self.fake.close()

    def run_coach(self, room: FakeRoom, said: List[tuple]) -> coach.Coach:
        async def go() -> coach.Coach:
            models = coach.Models(self.config)
            c = coach.Coach(room, "seller-abc123", models, self.config.level)
            for identity, text in said:
                self.fake.heard.append(text)
                await c._heard(tone(1.0), identity)
                if c._hinting is not None:
                    await c._hinting
            await models.close()
            return c

        return asyncio.run(go())

    def test_hints_and_transcript_go_to_the_salesperson_only(self):
        room = FakeRoom()
        c = self.run_coach(room, [("seller-abc123", "Thanks for your time today."),
                                  ("customer-def456", "We are not sure it fits our budget.")])
        self.assertEqual(self.fake.authorization, "Bearer model-key")
        self.assertEqual(c.lines, ["Salesperson: Thanks for your time today.",
                                   "Customer: We are not sure it fits our budget."])
        self.assertTrue(room.sent)
        for message in room.sent:
            self.assertEqual(message["to"], ["seller-abc123"])
        topics = [m["topic"] for m in room.sent]
        self.assertEqual(topics, ["transcript", "transcript", "coach.hint"])
        self.assertEqual(room.sent[1]["payload"]["speaker"], "customer-def456")
        self.assertEqual(room.sent[2]["payload"], {"hint": "Ask what budget they have in mind", "kind": "question"})
        # Only the customer's words ask for a hint, and the model reads the whole call.
        self.assertEqual(len(self.fake.chats), 1)
        self.assertIn("Customer: We are not sure", self.fake.chats[0]["messages"][1]["content"])
        self.assertIn("Salesperson: Thanks", self.fake.chats[0]["messages"][1]["content"])

    def test_no_hint_sends_nothing(self):
        self.fake.hint = '{"hint": ""}'
        room = FakeRoom()
        self.run_coach(room, [("customer-def456", "Hello.")])
        self.assertEqual([m["topic"] for m in room.sent], ["transcript"])

    def test_the_first_send_is_tried_again(self):
        room = FakeRoom(failures=2)
        self.run_coach(room, [("customer-def456", "Hello.")])
        self.assertEqual([m["topic"] for m in room.sent], ["transcript", "coach.hint"])

    def test_role(self):
        self.assertEqual(coach.role_of("seller-0a0b0c"), "Salesperson")
        self.assertEqual(coach.role_of("customer-0a0b0c"), "Customer")


class TokenTest(unittest.TestCase):
    def test_coach_token(self):
        claims = decode_token(coach.mint_token(AccessToken(SECRET), "coach-1")).claims
        self.assertEqual(claims["sub"], "coach")
        self.assertEqual(claims["room"], "coach-1")
        self.assertEqual(claims["maxResolution"], "720p")
        self.assertFalse(claims["grants"]["publish"])
        self.assertTrue(claims["grants"]["message"])

    def test_person_token(self):
        claims = decode_token(server.mint_person_token(AccessToken(SECRET), "coach-1", "customer-0a0b0c", "Customer")).claims
        self.assertEqual(claims["maxResolution"], "720p")  # the same in the whole room
        self.assertFalse(claims["grants"]["message"])
        self.assertEqual(sorted(claims["grants"]["sources"]), ["camera", "microphone"])

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        with self.assertRaises(server.Refused) as e:
            server.check_passcode("wrong", PASSCODE)
        self.assertEqual(e.exception.status, 401)
        with self.assertRaises(server.Refused) as e:
            server.check_passcode(None, PASSCODE)
        self.assertEqual(e.exception.status, 401)
        with self.assertRaises(server.Refused) as e:
            server.check_passcode("short", "short")
        self.assertEqual(e.exception.status, 503)


class FakeCalls(server.Calls):
    """Calls whose coach waits until ``end`` instead of joining a room."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.started: List[tuple] = []
        self.end = asyncio.Event()

    async def _run(self, room: str, seller: str) -> None:
        self.started.append((room, seller))
        await self.end.wait()


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.loop = asyncio.new_event_loop()
        self.thread = threading.Thread(target=self.loop.run_forever, daemon=True)
        self.thread.start()
        config = coach.Config.from_env(env())
        self.calls = asyncio.run_coroutine_threadsafe(self._calls(config), self.loop).result()
        handler = server.make_handler(server.API(PASSCODE, config, None, self.calls))
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    async def _calls(self, config: coach.Config) -> FakeCalls:
        return FakeCalls(asyncio.get_running_loop(), config, limit=1)

    async def _end(self) -> None:
        """Lets the waiting coaches finish before the loop stops."""
        self.calls.end.set()
        await asyncio.sleep(0.05)

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        asyncio.run_coroutine_threadsafe(self._end(), self.loop).result(5)
        self.loop.call_soon_threadsafe(self.loop.stop)
        self.thread.join(5)
        self.loop.close()

    def post(self, path: str, body: Dict[str, Any]) -> tuple:
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(),
                                     headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read())

    def test_health_and_page(self):
        with urllib.request.urlopen(self.base + "/healthz", timeout=5) as res:
            self.assertEqual(res.status, 200)
        with urllib.request.urlopen(self.base + "/", timeout=5) as res:
            self.assertIn(b"seller-form", res.read())

    def test_a_call_from_start_to_reconnect(self):
        self.assertEqual(self.post("/api/calls", {"passcode": "wrong"})[0], 401)
        status, call = self.post("/api/calls", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        self.assertTrue(call["room"].startswith("coach-"))
        self.assertEqual(call["coach"], "coach")
        seller = decode_token(call["token"]).claims
        self.assertEqual((seller["room"], seller["sub"]), (call["room"], call["identity"]))
        self.assertEqual(self.calls.started, [(call["room"], call["identity"])])

        # One coach at a time here (MAX_CALLS=1).
        self.assertEqual(self.post("/api/calls", {"passcode": PASSCODE})[0], 503)

        # The salesperson reconnects: same room and identity, no second coach.
        status, again = self.post("/api/calls", {"passcode": PASSCODE, "room": call["room"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(again["token"]).claims["sub"], call["identity"])
        self.assertEqual(len(self.calls.started), 1)
        self.assertEqual(self.post("/api/calls", {"passcode": PASSCODE, "room": "coach-other"})[0], 404)

        # The customer joins with the invite code, and keeps the identity on reconnect.
        self.assertEqual(self.post("/api/join", {"invite": "made-up"})[0], 404)
        self.assertEqual(self.post("/api/join", {})[0], 404)
        status, guest = self.post("/api/join", {"invite": call["invite"]})
        self.assertEqual(status, 200)
        self.assertRegex(guest["identity"], r"^customer-[0-9a-f]{6}$")
        self.assertNotIn("invite", guest)
        self.assertNotIn("coach", guest)
        claims = decode_token(guest["token"]).claims
        self.assertEqual(claims["room"], call["room"])
        status, back = self.post("/api/join", {"invite": call["invite"], "identity": guest["identity"]})
        self.assertEqual(decode_token(back["token"]).claims["sub"], guest["identity"])
        # An identity of another shape is not taken over.
        status, other = self.post("/api/join", {"invite": call["invite"], "identity": call["identity"]})
        self.assertNotEqual(decode_token(other["token"]).claims["sub"], call["identity"])

    def test_bad_bodies(self):
        req = urllib.request.Request(self.base + "/api/calls", data=b"not json", headers={"content-type": "application/json"})
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req, timeout=5)
        e.exception.close()
        self.assertEqual(e.exception.code, 400)
        self.assertEqual(self.post("/api/nothing", {})[0], 404)

    def test_not_configured(self):
        api = server.API(PASSCODE, None, "Set OPENAI_STT_MODEL (see .env.example).", None)
        with self.assertRaises(server.Refused) as e:
            api.seller({"passcode": PASSCODE})
        self.assertEqual(e.exception.status, 503)
        self.assertIn("OPENAI_STT_MODEL", str(e.exception))


if __name__ == "__main__":
    unittest.main()
