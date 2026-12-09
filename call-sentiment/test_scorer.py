"""Tests without network or keys: python -m unittest (or pytest).

The speech and language model endpoints are replaced by httpx.MockTransport,
and the room by small fakes."""

from __future__ import annotations

import array
import asyncio
import json
import math
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
from purpleume import AccessToken, decode_token, rtc

import scorer
import server
from tone import Score, Tone, ToneConfig, Trend, parse_score

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
CUSTOMERS, STAFF = "customer passcode 1", "staff passcode 123"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "CUSTOMER_PASSCODE": CUSTOMERS,
    "STAFF_PASSCODE": STAFF,
    "OPENAI_BASE_URL": "https://llm.example.com/v1",
    "OPENAI_API_KEY": "llm-key",
    "OPENAI_CHAT_MODEL": "qwen3-8b",
    "OPENAI_STT_MODEL": "whisper-1",
}


def tone(seconds: float, rate: int = 16000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 16000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 16000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = scorer.Config.from_env(ENV)
        self.assertEqual((c.tone.base_url, c.tone.chat_model, c.tone.stt_model, c.timeline_dir), (
            "https://llm.example.com/v1", "qwen3-8b", "whisper-1", "timelines"))
        self.assertIsNone(c.tone.speech_base_url)

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            scorer.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_STT_MODEL"):
            scorer.Config.from_env({**ENV, "OPENAI_STT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "SPEECH_BASE_URL"):
            scorer.Config.from_env({**ENV, "SPEECH_BASE_URL": "ftp://speech"})
        with self.assertRaisesRegex(ValueError, "SCORER_VAD_LEVEL"):
            scorer.Config.from_env({**ENV, "SCORER_VAD_LEVEL": "loud"})

    def test_keys_stay_out_of_repr(self):
        self.assertNotIn("llm-key", repr(ToneConfig.from_env(ENV)))


class ScoreTest(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(parse_score('{"label": "Frustrated", "score": -0.7, "reason": "waited an hour"}'),
                         Score("frustrated", -0.7, "waited an hour"))
        self.assertEqual(parse_score('```json\n{"label":"pleased","score":3,"reason":"thanks"}\n```').score, 1.0)
        with self.assertRaises(ValueError):
            parse_score("The customer sounds fine.")
        with self.assertRaises(ValueError):
            parse_score('{"label": "angry", "score": -1}')

    def test_trend(self):
        t = Trend()
        self.assertEqual([t.add(s) for s in (0.4, -0.8, -0.6)], [0.4, -0.2, -0.33])
        self.assertFalse(t.alert)
        t.add(-0.9)
        self.assertTrue(t.alert)  # the last three average -0.77


class ToneTest(unittest.TestCase):
    def test_transcribe_and_score(self):
        seen = []

        def endpoint(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            if request.url.path == "/v1/audio/transcriptions":
                return httpx.Response(200, json={"text": " I waited an hour. "})
            body = json.loads(request.content)
            self.assertEqual(body["messages"][1]["content"], "AGENT: Hello\nCUSTOMER: I waited an hour.")
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"label":"frustrated","score":-0.6,"reason":"long wait"}'}}]})

        async def go():
            t = Tone(ToneConfig.from_env(ENV), transport=httpx.MockTransport(endpoint))
            try:
                return await t.transcribe(tone(1), 16000), await t.score(["AGENT: Hello", "CUSTOMER: I waited an hour."])
            finally:
                await t.close()

        text, score = asyncio.run(go())
        self.assertEqual((text, score.label, score.score), ("I waited an hour.", "frustrated", -0.6))
        self.assertTrue(all(r.headers["authorization"] == "Bearer llm-key" for r in seen))
        self.assertIn(b"whisper-1", seen[0].content)

    def test_error(self):
        async def go():
            t = Tone(ToneConfig.from_env(ENV), transport=httpx.MockTransport(lambda r: httpx.Response(404, text="no model")))
            try:
                await t.score(["CUSTOMER: hi"])
            finally:
                await t.close()

        with self.assertRaisesRegex(RuntimeError, "404"):
            asyncio.run(go())


class TurnsTest(unittest.TestCase):
    def test_two_turns_and_a_click(self):
        t = scorer.Turns(500)
        heard = [x for x in (t.feed(c) for c in chunks(tone(1) + silence(1) + tone(0.1) + silence(1) + tone(1.5) + silence(1))) if x]
        self.assertEqual(len(heard), 2)
        self.assertGreater(len(heard[1]) / 2 / 16000, 1.5)


class Person:
    def __init__(self, identity):
        self.identity = identity


class FakeRoom:
    def __init__(self, *identities):
        self.participants = [Person(i) for i in identities]
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload), list(to or [])))


class FakeTone:
    def __init__(self, *scores):
        self.scores = list(scores)
        self.seen = []

    async def score(self, lines):
        self.seen.append(list(lines))
        return self.scores.pop(0)


class CallTest(unittest.TestCase):
    def test_scores_go_to_staff_only(self):
        room = FakeRoom("customer-aaaaaa", "agent-bbbbbb", "supervisor-cccccc")
        scores = FakeTone(Score("frustrated", -0.6, "long wait"), Score("frustrated", -0.8, "repeats"),
                          Score("frustrated", -0.5, "still broken"))
        call = scorer.Call(room, scores)  # type: ignore[arg-type]

        async def go():
            await call.turn("agent-bbbbbb", "Hello, how can I help?")
            for text in ("I waited an hour.", "It still does not work.", "This is the third call."):
                await call.turn("customer-aaaaaa", text)

        asyncio.run(go())
        staff = ["agent-bbbbbb", "supervisor-cccccc"]
        self.assertTrue(all(to == staff for _, _, to in room.sent))  # never the customer
        transcripts = [b for topic, b, _ in room.sent if topic == "transcript"]
        self.assertEqual([(t["speaker"], t["final"]) for t in transcripts][:2], [("agent-bbbbbb", True), ("customer-aaaaaa", True)])
        tones = [b for topic, b, _ in room.sent if topic == "tone"]
        self.assertEqual([t["label"] for t in tones], ["frustrated"] * 3)
        self.assertEqual([t["alert"] for t in tones], [False, False, True])
        self.assertEqual(tones[-1]["average"], -0.63)
        # The agent's line is context for the model, but only customer turns are scored.
        self.assertEqual(scores.seen[0], ["AGENT: Hello, how can I help?", "CUSTOMER: I waited an hour."])
        self.assertEqual(len(call.timeline), 3)

    def test_nobody_to_tell(self):
        room = FakeRoom("customer-aaaaaa")
        call = scorer.Call(room, FakeTone(Score("calm", 0.1, "asks a question")))  # type: ignore[arg-type]
        asyncio.run(call.turn("customer-aaaaaa", "Where is my order?"))
        self.assertEqual(room.sent, [])
        self.assertEqual(len(call.timeline), 1)  # still kept for the ticket

    def test_retry_while_messages_open(self):
        room = FakeRoom("agent-bbbbbb")
        failing = [rtc.RTCError("not_connected", "messages are not open yet")]
        send = room.send_message

        async def flaky(payload, *, topic=None, to=None):
            if failing:
                raise failing.pop()
            await send(payload, topic=topic, to=to)

        room.send_message = flaky  # type: ignore[method-assign]
        call = scorer.Call(room, FakeTone())  # type: ignore[arg-type]
        asyncio.run(call.turn("agent-bbbbbb", "Hello"))
        self.assertEqual(len(room.sent), 1)

    def test_timeline_file(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(scorer.save_timeline(d, "ticket-1", []))
            path = scorer.save_timeline(d, "ticket-1", [{"turn": 1, "label": "calm"}])
            self.assertEqual(path, Path(d) / "ticket-1.json")
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))[0]["label"], "calm")


class TokenTest(unittest.TestCase):
    def test_scorer_token(self):
        claims = decode_token(scorer.mint_token(AccessToken(SECRET), "ticket-1042")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("ticket-1042", "tone-scorer", "audio"))
        self.assertEqual(claims["grants"], {"publish": False, "subscribe": True, "message": True})

    def test_person_token(self):
        claims = decode_token(server.mint_person_token(AccessToken(SECRET), "ticket-1042", "customer-abcdef", "Aiko")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})
        self.assertEqual((claims["maxResolution"], claims["exp"] - claims["iat"]), ("audio", 600))

    def test_passcode(self):
        server.check_passcode(STAFF, STAFF, "STAFF_PASSCODE")
        for wrong in ("", CUSTOMERS, None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, STAFF, "STAFF_PASSCODE")
            self.assertEqual(e.exception.status, 401)
        with self.assertRaisesRegex(server.Refused, "STAFF_PASSCODE"):
            server.check_passcode("short", "short", "STAFF_PASSCODE")


class FakeScorers:
    def __init__(self):
        self.rooms = []

    def ensure(self, room):
        self.rooms.append(room)


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.scorers = FakeScorers()
        handler = server.make_handler(ENV, scorer.Config.from_env(ENV), None, self.scorers)  # type: ignore[arg-type]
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
        self.assertEqual(self.call("/style.css")[0], 200)

    def test_roles(self):
        ask = {"ticket": "1042", "name": "Aiko"}
        self.assertEqual(self.call("/api/token", {**ask, "role": "admin", "passcode": STAFF})[0], 400)
        # A customer's passcode does not make anyone staff.
        self.assertEqual(self.call("/api/token", {**ask, "role": "agent", "passcode": CUSTOMERS})[0], 401)
        self.assertEqual(self.call("/api/token", {**ask, "role": "customer", "passcode": CUSTOMERS, "ticket": "12a"})[0], 400)
        status, body = self.call("/api/token", {**ask, "role": "customer", "passcode": CUSTOMERS})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertTrue(body["identity"].startswith("customer-"))
        self.assertEqual((body["room"], body["scorer"]), ("ticket-1042", "tone-scorer"))
        self.assertEqual(decode_token(body["token"]).claims["room"], "ticket-1042")
        status, agent = self.call("/api/token", {**ask, "role": "agent", "passcode": STAFF})
        self.assertTrue(json.loads(agent)["identity"].startswith("agent-"))
        status, sup = self.call("/api/token", {**ask, "role": "supervisor", "passcode": STAFF})
        self.assertTrue(json.loads(sup)["identity"].startswith("supervisor-"))
        self.assertEqual(self.scorers.rooms, ["ticket-1042", "ticket-1042"])  # not for the supervisor
        # Asking again with the same identity; never another role's identity.
        status, again = self.call("/api/token", {**ask, "role": "customer", "passcode": CUSTOMERS, "identity": body["identity"]})
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["sub"], body["identity"])
        self.assertEqual(self.call("/api/token", {**ask, "role": "customer", "passcode": CUSTOMERS, "identity": "agent-abcdef"})[0], 400)

    def test_not_configured(self):
        handler = server.make_handler(ENV, None, "Set OPENAI_CHAT_MODEL", None)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            base = "http://127.0.0.1:%d" % httpd.server_address[1]
            with urllib.request.urlopen(base + "/healthz") as res:
                self.assertEqual(res.status, 200)
            req = urllib.request.Request(base + "/api/token", data=json.dumps(
                {"role": "customer", "passcode": CUSTOMERS, "ticket": "1", "name": "A"}).encode())
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(req)
            e.exception.close()
            self.assertEqual(e.exception.code, 503)
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
