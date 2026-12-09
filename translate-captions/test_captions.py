"""Tests without network or keys: python -m unittest (or pytest).

The speech and translation endpoints are replaced by httpx.MockTransport, and
the room by a small fake."""

from __future__ import annotations

import array
import asyncio
import datetime
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import httpx
from purpleume import decode_token
from purpleume import rtc

import captioner
import server
from llm import LLM, language_code

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {"PURPLEUME_API_SECRET": SECRET, "OPENAI_API_KEY": "sk-test", "CAPTION_LANGUAGES": "en, ja, es"}


def tone(seconds: float, rate: int = 16000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 16000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 16000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


def message(identity, payload, topic=captioner.LANGUAGE_TOPIC):
    sender = rtc.MessageSender(sid="PA_" + identity, identity=identity) if identity else None
    return rtc.Message(payload=payload, topic=topic, sender=sender, sent_at=datetime.datetime.now(datetime.timezone.utc))


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload), list(to) if to else None))


def endpoint(seen, spoken="english", fail=()):
    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": " Good morning, everyone. ", "language": spoken})
        if request.url.path == "/v1/chat/completions":
            body = json.loads(request.content)
            system = body["messages"][0]["content"]
            language = system.split(" into ")[1].split(".")[0]
            if language in fail:
                return httpx.Response(500, json={"error": "down"})
            return httpx.Response(200, json={"choices": [{"message": {"content": "<%s> %s" % (language, body["messages"][1]["content"])}}]})
        return httpx.Response(404)
    return handle


class LinesTest(unittest.TestCase):
    def test_a_line_at_a_pause(self):
        lines = captioner.Lines(16000, 500)
        got = [x for x in (lines.feed(c) for c in chunks(silence(0.5) + tone(1.2) + silence(1))) if x]
        self.assertEqual(len(got), 1)
        self.assertGreater(len(got[0]) / 2 / 16000, 1.2)

    def test_a_click_is_no_line(self):
        lines = captioner.Lines(16000, 500)
        self.assertEqual([x for x in (lines.feed(c) for c in chunks(tone(0.1) + silence(1))) if x], [])


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = captioner.Config.from_env(ENV)
        self.assertEqual(c.languages, ("en", "ja", "es"))
        self.assertEqual((c.llm.base_url, c.llm.stt_model, c.llm.chat_model), ("https://api.openai.com/v1", "whisper-1", "gpt-4o-mini"))
        self.assertNotIn("sk-test", repr(c.llm))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            captioner.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_API_KEY"):
            captioner.Config.from_env({"PURPLEUME_API_SECRET": SECRET})
        with self.assertRaisesRegex(ValueError, "CAPTION_LANGUAGES"):
            captioner.Config.from_env({**ENV, "CAPTION_LANGUAGES": "en,<script>"})

    def test_language_code(self):
        self.assertEqual([language_code(x) for x in ("japanese", "Spanish", "en", "pt-BR", "", None)], ["ja", "es", "en", "pt", None, None])


class LLMTest(unittest.TestCase):
    def test_requests(self):
        seen = []
        config = captioner.Config.from_env(ENV)

        async def go():
            llm = LLM(config.llm, transport=httpx.MockTransport(endpoint(seen, spoken="japanese")))
            try:
                return await llm.transcribe(tone(1), 16000), await llm.translate("おはよう", "es")
            finally:
                await llm.close()

        heard, translated = asyncio.run(go())
        self.assertEqual(heard, ("Good morning, everyone.", "ja"))
        self.assertEqual(translated, "<Spanish> おはよう")
        self.assertIn(b"verbose_json", seen[0].content)
        self.assertNotIn(b'name="language"', seen[0].content)  # the model detects it
        body = json.loads(seen[1].content)
        self.assertEqual((body["model"], body["temperature"]), ("gpt-4o-mini", 0))
        self.assertEqual(seen[1].headers["authorization"], "Bearer sk-test")


class CaptionerTest(unittest.TestCase):
    def setUp(self):
        self.config = captioner.Config.from_env(ENV)
        self.room = FakeRoom()

    def make(self, seen, **kw):
        return captioner.Captioner(self.room, self.config,  # type: ignore[arg-type]
                                   llm=LLM(self.config.llm, transport=httpx.MockTransport(endpoint(seen, **kw))))

    def test_language_table(self):
        c = captioner.Captioner(self.room, self.config)  # type: ignore[arg-type]
        c.on_message(message("user-aaaaaa", '{"language": "ja"}'))
        c.on_message(message("user-bbbbbb", '{"language": "ja"}'))
        c.on_message(message("user-cccccc", '{"language": "es"}'))
        c.on_message(message("user-dddddd", '{"language": "fr"}'))  # not offered: costs nothing
        c.on_message(message("user-eeeeee", "not json"))
        c.on_message(message("user-ffffff", '{"language": "en"}', topic="chat"))
        c.on_message(message(None, '{"language": "en"}'))  # from a backend, not a viewer
        self.assertEqual(c.readers(), {"ja": ["user-aaaaaa", "user-bbbbbb"], "es": ["user-cccccc"]})
        c.on_message(message("user-cccccc", '{"language": "ja"}'))  # changed their mind
        c.left("user-aaaaaa")
        self.assertEqual(c.readers(), {"ja": ["user-bbbbbb", "user-cccccc"]})
        asyncio.run(c.close())

    def test_one_translation_per_language_read(self):
        seen = []

        async def go():
            c = self.make(seen)
            for identity, language in [("user-aaaaaa", "ja"), ("user-bbbbbb", "ja"), ("user-cccccc", "es"), ("user-dddddd", "en")]:
                c.on_message(message(identity, json.dumps({"language": language})))
            await c._caption(tone(1), "user-dddddd")
            await c.close()

        asyncio.run(go())
        topic, original, to = self.room.sent[0]
        self.assertEqual((topic, to), ("transcript", None))  # for everybody
        self.assertEqual(original, {"segment": "user-dddddd-1", "text": "Good morning, everyone.", "final": True,
                                    "speaker": "user-dddddd", "language": "en"})
        translations = sorted((b["language"], b["text"], tuple(to)) for t, b, to in self.room.sent[1:])
        self.assertEqual(translations, [
            ("es", "<Spanish> Good morning, everyone.", ("user-cccccc",)),
            ("ja", "<Japanese> Good morning, everyone.", ("user-aaaaaa", "user-bbbbbb")),
        ])
        self.assertTrue(all(t == "caption.translation" for t, _, _ in self.room.sent[1:]))
        self.assertEqual(len([r for r in seen if r.url.path.endswith("chat/completions")]), 2)  # none into English

    def test_many_readers_and_a_failed_language(self):
        seen = []

        async def go():
            c = self.make(seen, fail=("Spanish",))
            for i in range(20):
                c.on_message(message("user-%06d" % i, '{"language": "ja"}'))
            c.on_message(message("user-spanis", '{"language": "es"}'))
            await c._caption(tone(1), "user-000000")
            await c.close()

        asyncio.run(go())
        sizes = [len(to) for t, b, to in self.room.sent if t == "caption.translation"]
        self.assertEqual(sizes, [16, 4])  # at most 16 identities in one message
        self.assertEqual(self.room.sent[0][0], "transcript")  # the original went out anyway


class TokenTest(unittest.TestCase):
    def test_captioner_token(self):
        claims = decode_token(captioner.mint_token(captioner.AccessToken(SECRET), "standup")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("standup", "captioner", "720p"))
        self.assertEqual(claims["grants"], {"publish": False, "subscribe": True, "message": True})

    def test_person_token(self):
        claims = decode_token(server.mint_person_token(captioner.AccessToken(SECRET), "standup", "user-abcdef", "Ana")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": True})
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)


class FakeCaptioners:
    def __init__(self):
        self.rooms = []

    def ensure(self, room):
        self.rooms.append(room)


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.captioners = FakeCaptioners()
        handler = server.make_handler(PASSCODE, captioner.Config.from_env(ENV), None, self.captioners)  # type: ignore[arg-type]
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
        good = {"passcode": PASSCODE, "room": "standup", "name": "Ana"}
        self.assertEqual(self.call("/api/token", {**good, "passcode": "wrong"})[0], 401)
        self.assertEqual(self.call("/api/token", {**good, "room": "Not A Room"})[0], 400)
        self.assertEqual(self.call("/api/token", {**good, "name": ""})[0], 400)
        self.assertEqual(self.call("/api/token", {**good, "identity": "captioner"})[0], 400)
        status, body = self.call("/api/token", good)
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["captioner"], body["languages"]), ("captioner", ["en", "ja", "es"]))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"]), ("standup", body["identity"], "Ana"))
        self.assertEqual(self.captioners.rooms, ["standup"])


if __name__ == "__main__":
    unittest.main()
