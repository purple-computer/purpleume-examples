"""Tests without network or keys: python -m unittest (or pytest).

The Gemini API and the speech server are replaced by httpx.MockTransport
(the Gemini API answers with server-sent events like the real one), and the
room by small fakes."""

from __future__ import annotations

import array
import asyncio
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import httpx
from purpleume import decode_token

import agent
import server
from gemini import BLOCKED, Gemini, GeminiConfig, sentences
from speech import Speech, SpeechConfig, to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "GEMINI_API_KEY": "gemini-made-up",
    "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_STT_MODEL": "whisper",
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


async def collect(aiter):
    return [x async for x in aiter]


async def pieces(*parts):
    for p in parts:
        yield p


def gemini_events(chunks) -> bytes:
    """A streamed answer of streamGenerateContent with alt=sse."""
    return "".join("data: %s\r\n\r\n" % json.dumps(c) for c in chunks).encode()


def text_chunk(text, finish=None):
    candidate = {"content": {"role": "model", "parts": [{"text": text}]}}
    if finish:
        candidate["finishReason"] = finish
    return {"candidates": [candidate]}


def gemini_server(answer, seen):
    """A made-up Gemini API: ``answer(body) -> list of chunks``."""
    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, headers={"content-type": "text/event-stream"},
                              content=gemini_events(answer(json.loads(request.content))))
    return httpx.MockTransport(handle)


class UtterancesTest(unittest.TestCase):
    def test_one_utterance(self):
        u = agent.Utterances(24000, 500)
        events = [e for e in (u.feed(c) for c in chunks(silence(1) + tone(1.5) + silence(1.5))) if e is not None]
        self.assertEqual(events[0], "start")
        self.assertEqual(len(events), 2)
        self.assertGreater(len(events[1]) / 2 / 24000, 1.5)


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = agent.Config.from_env(ENV)
        self.assertEqual((c.gemini.model, c.gemini.base_url), ("gemini-flash-latest", "https://generativelanguage.googleapis.com/v1beta"))
        self.assertEqual((c.speech.base_url, c.speech.tts_voice), ("http://127.0.0.1:8000/v1", "af_heart"))

    def test_model_language_and_base_url(self):
        c = GeminiConfig.from_env({**ENV, "GEMINI_MODEL": "gemini-2.5-flash", "AGENT_LANGUAGE": "ja",
                                   "GEMINI_BASE_URL": "http://127.0.0.1:9/v1beta/"})
        self.assertEqual((c.model, c.base_url), ("gemini-2.5-flash", "http://127.0.0.1:9/v1beta"))
        self.assertIn("code ja", c.prompt)

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "GEMINI_API_KEY"):
            agent.Config.from_env({**ENV, "GEMINI_API_KEY": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            agent.Config.from_env({**ENV, "OPENAI_TTS_VOICE": ""})
        with self.assertRaisesRegex(ValueError, "GEMINI_BASE_URL"):
            agent.Config.from_env({**ENV, "GEMINI_BASE_URL": "ftp://x"})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env({**ENV, "OPENAI_API_KEY": "speech-key"})
        self.assertNotIn("gemini-made-up", repr(c.gemini))
        self.assertNotIn("speech-key", repr(c.speech))


class GeminiTest(unittest.TestCase):
    def test_streamed_answer(self):
        seen = []
        chunks = [text_chunk("We have flights to Lisbon "), {"candidates": [{"content": {"parts": [{"text": "thinking...", "thought": True}]}}]},
                  text_chunk("every morning."), text_chunk("", "STOP")]

        async def go():
            g = Gemini(GeminiConfig.from_env(ENV), transport=gemini_server(lambda body: chunks, seen))
            try:
                return await collect(g.chat([{"role": "user", "content": "Lisbon?"}, {"role": "assistant", "content": "Yes."},
                                             {"role": "user", "content": "When?"}]))
            finally:
                await g.close()

        self.assertEqual("".join(asyncio.run(go())), "We have flights to Lisbon every morning.")
        request = seen[0]
        self.assertEqual(request.url.path, "/v1beta/models/gemini-flash-latest:streamGenerateContent")
        self.assertEqual(request.url.params["alt"], "sse")
        self.assertNotIn("key", request.url.params)  # the key travels in a header
        self.assertEqual(request.headers["x-goog-api-key"], "gemini-made-up")
        body = json.loads(request.content)
        self.assertIn("spoken", body["systemInstruction"]["parts"][0]["text"])
        self.assertEqual([c["role"] for c in body["contents"]], ["user", "model", "user"])

    def test_blocked_is_spoken(self):
        async def go(chunks):
            g = Gemini(GeminiConfig.from_env(ENV), transport=gemini_server(lambda body: chunks, []))
            try:
                return await collect(g.chat([{"role": "user", "content": "..."}]))
            finally:
                await g.close()

        self.assertEqual(asyncio.run(go([{"promptFeedback": {"blockReason": "SAFETY"}}])), [BLOCKED])
        self.assertEqual(asyncio.run(go([text_chunk("", "SAFETY")])), [BLOCKED])
        # Blocked after something was said: nothing is added.
        self.assertEqual(asyncio.run(go([text_chunk("Well."), text_chunk("", "SAFETY")])), ["Well."])

    def test_error(self):
        async def go():
            g = Gemini(GeminiConfig.from_env(ENV), transport=httpx.MockTransport(lambda r: httpx.Response(400, json={"error": "bad model"})))
            try:
                await collect(g.chat([]))
            finally:
                await g.close()

        with self.assertRaisesRegex(RuntimeError, "400"):
            asyncio.run(go())


class SentencesTest(unittest.TestCase):
    def test_english(self):
        got = asyncio.run(collect(sentences(pieces("Sure. The weather", " is fine today. Bring", " an umbrella anyway"))))
        self.assertEqual(got, ["Sure. The weather is fine today.", "Bring an umbrella anyway"])

    def test_short_sentence_at_the_end_of_a_piece(self):
        got = asyncio.run(collect(sentences(pieces("Hi there. ", "How are you today?"))))
        self.assertEqual(got, ["Hi there. How are you today?"])

    def test_japanese(self):
        got = asyncio.run(collect(sentences(pieces("今日は晴れです。午後から", "雨が降るかもしれません。傘を"))))
        self.assertEqual(got, ["今日は晴れです。午後から雨が降るかもしれません。", "傘を"])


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


class ConverseTest(unittest.TestCase):
    """Two turns through a made-up speech server and Gemini API."""

    def test_two_turns(self):
        heard = iter(["Where is my order?", "It is number one two three."])
        spoken = []

        def speech_server(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/v1/audio/transcriptions":
                return httpx.Response(200, json={"text": next(heard)})
            if request.url.path == "/v1/audio/speech":
                spoken.append(json.loads(request.content)["input"])
                return httpx.Response(200, content=to_wav(tone(0.3, 22050), 22050))
            return httpx.Response(404)

        def answer(body):
            if len(body["contents"]) == 1:
                return [text_chunk("I can check that. "), text_chunk("What is the order number?", "STOP")]
            return [text_chunk("Order one two three ships tomorrow.", "STOP")]

        seen = []
        config = agent.Config.from_env(ENV)
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = agent.Agent(room, voice, config,  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=httpx.MockTransport(speech_server)),
                            gemini=Gemini(config.gemini, transport=gemini_server(answer, seen)))
            await a._converse(tone(1), "guest-abc123")
            await a._converse(tone(1), "guest-abc123")
            await a.close()

        asyncio.run(go())
        self.assertEqual(spoken, ["I can check that.", "What is the order number?", "Order one two three ships tomorrow."])
        self.assertEqual(len(voice.pushed), 3)
        # The second request carries the whole conversation.
        self.assertEqual([c["role"] for c in json.loads(seen[1].content)["contents"]], ["user", "model", "user"])
        states = [body["state"] for topic, body in room.sent if topic == "agent.state"]
        self.assertEqual(states, ["thinking", "speaking", "thinking", "speaking"])
        final = [body for topic, body in room.sent if topic == "transcript" and body["final"] and "speaker" not in body]
        self.assertEqual(final[-1]["text"], "Order one two three ships tomorrow.")
        mine = [body["text"] for topic, body in room.sent if topic == "transcript" and body.get("speaker") == "guest-abc123"]
        self.assertEqual(mine, ["Where is my order?", "It is number one two three."])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "gemini-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("gemini-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "gemini-1", "guest-abcdef")).claims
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


class FakeConversations:
    def __init__(self, limit=1):
        self.started, self.limit = [], limit

    def start(self):
        if len(self.started) >= self.limit:
            raise server.Refused(503, "Every agent is busy. Try again in a minute.")
        self.started.append(True)
        return "gemini-%d" % len(self.started)

    def active(self, room):
        return room == "gemini-1"


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.config = agent.Config.from_env(ENV)
        self.conversations = FakeConversations()
        handler = server.make_handler(PASSCODE, self.config, None, self.conversations)  # type: ignore[arg-type]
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
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"]), ("gemini-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("gemini-1", body["identity"]))
        self.assertEqual(len(self.conversations.started), 1)
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "gemini-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "gemini-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "gemini-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "gemini-1", "identity": "agent"})[0], 404)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set GEMINI_API_KEY", None)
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
