"""Tests without network or keys: python -m unittest (or pytest).

The Anthropic API is a small HTTP server in this process that answers like
the real one (server-sent events); the speech server is replaced by
httpx.MockTransport, and the room by small fakes."""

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

import httpx
from purpleume import decode_token

import agent
import server
from claude import DECLINED, Claude, ClaudeConfig, conversation, sentences
from speech import Speech, SpeechConfig, to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "ANTHROPIC_API_KEY": "sk-ant-made-up",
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


def sse(name: str, data: dict) -> bytes:
    return ("event: %s\ndata: %s\n\n" % (name, json.dumps(data))).encode()


def message_events(texts, stop_reason="end_turn") -> bytes:
    """The events of one streamed answer of the Messages API."""
    out = sse("message_start", {"type": "message_start", "message": {
        "id": "msg_test", "type": "message", "role": "assistant", "model": "claude-sonnet-5-5", "content": [],
        "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 0}}})
    if texts:
        out += sse("content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
        for t in texts:
            out += sse("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": t}})
        out += sse("content_block_stop", {"type": "content_block_stop", "index": 0})
    out += sse("message_delta", {"type": "message_delta", "delta": {"stop_reason": stop_reason, "stop_sequence": None},
                                 "usage": {"output_tokens": 5}})
    return out + sse("message_stop", {"type": "message_stop"})


class FakeAnthropic:
    """POST /v1/messages answered with ``answer(body) -> (texts, stop_reason)``."""

    def __init__(self, answer):
        self.requests = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                fake.requests.append((self.path, dict(self.headers), body))
                data = message_events(*answer(body))
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.url = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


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
        self.assertEqual((c.claude.model, c.claude.base_url), ("claude-sonnet-5-5", None))
        self.assertEqual((c.speech.base_url, c.speech.tts_voice), ("http://127.0.0.1:8000/v1", "af_heart"))

    def test_model_language_and_base_url(self):
        c = ClaudeConfig.from_env({**ENV, "ANTHROPIC_MODEL": "claude-opus-5-5", "AGENT_LANGUAGE": "ja",
                                   "ANTHROPIC_BASE_URL": "http://127.0.0.1:9/"})
        self.assertEqual(c.model, "claude-opus-5-5")
        self.assertIn("code ja", c.prompt)

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "ANTHROPIC_API_KEY"):
            agent.Config.from_env({**ENV, "ANTHROPIC_API_KEY": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            agent.Config.from_env({**ENV, "OPENAI_TTS_VOICE": ""})
        with self.assertRaisesRegex(ValueError, "ANTHROPIC_BASE_URL"):
            agent.Config.from_env({**ENV, "ANTHROPIC_BASE_URL": "ftp://x"})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env({**ENV, "OPENAI_API_KEY": "speech-key"})
        self.assertNotIn("sk-ant-made-up", repr(c.claude))
        self.assertNotIn("speech-key", repr(c.speech))


class ClaudeTest(unittest.TestCase):
    def test_streamed_answer(self):
        fake = FakeAnthropic(lambda body: (["Yes, we are open ", "until eight tonight."], "end_turn"))

        async def go():
            c = Claude(ClaudeConfig.from_env({**ENV, "ANTHROPIC_BASE_URL": fake.url}))
            try:
                return await collect(c.chat([{"role": "assistant", "content": "Hello"}, {"role": "user", "content": "Are you open?"}]))
            finally:
                await c.close()

        try:
            self.assertEqual("".join(asyncio.run(go())), "Yes, we are open until eight tonight.")
        finally:
            fake.close()
        path, headers, body = fake.requests[0]
        self.assertTrue(path.startswith("/v1/messages"))
        headers = {k.lower(): v for k, v in headers.items()}
        self.assertEqual(headers["authorization"], "Bearer sk-ant-made-up")
        self.assertIn("server-side-fallback-2026-07-01", headers["anthropic-beta"])
        self.assertEqual((body["model"], body["stream"], body["fallbacks"]), ("claude-sonnet-5-5", True, "default"))
        self.assertEqual(body["output_config"], {"effort": "low"})
        self.assertIn("spoken", body["system"])
        # The conversation begins with the customer.
        self.assertEqual(body["messages"], [{"role": "user", "content": "Are you open?"}])

    def test_refusal_is_spoken(self):
        fake = FakeAnthropic(lambda body: ([], "refusal"))

        async def go():
            c = Claude(ClaudeConfig.from_env({**ENV, "ANTHROPIC_BASE_URL": fake.url}))
            try:
                return await collect(c.chat([{"role": "user", "content": "..."}]))
            finally:
                await c.close()

        try:
            self.assertEqual(asyncio.run(go()), [DECLINED])
        finally:
            fake.close()

    def test_conversation(self):
        self.assertEqual(conversation([{"role": "assistant", "content": "a"}]), [])
        h = [{"role": "user", "content": "a"}, {"role": "user", "content": "b"}]
        self.assertEqual(conversation(h), h)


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
    """Two turns through a made-up speech server and Anthropic API."""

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
            if len(body["messages"]) == 1:
                return ["I can check that. ", "What is the order number?"], "end_turn"
            return ["Order one two three ships tomorrow."], "end_turn"

        fake = FakeAnthropic(answer)
        config = agent.Config.from_env({**ENV, "ANTHROPIC_BASE_URL": fake.url})
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = agent.Agent(room, voice, config,  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=httpx.MockTransport(speech_server)),
                            claude=Claude(config.claude))
            await a._converse(tone(1), "guest-abc123")
            await a._converse(tone(1), "guest-abc123")
            await a.close()

        try:
            asyncio.run(go())
        finally:
            fake.close()
        self.assertEqual(spoken, ["I can check that.", "What is the order number?", "Order one two three ships tomorrow."])
        self.assertEqual(len(voice.pushed), 3)
        # The second request carries the whole conversation.
        self.assertEqual([m["role"] for m in fake.requests[1][2]["messages"]], ["user", "assistant", "user"])
        states = [body["state"] for topic, body in room.sent if topic == "agent.state"]
        self.assertEqual(states, ["thinking", "speaking", "thinking", "speaking"])
        final = [body for topic, body in room.sent if topic == "transcript" and body["final"] and "speaker" not in body]
        self.assertEqual(final[-1]["text"], "Order one two three ships tomorrow.")
        mine = [body["text"] for topic, body in room.sent if topic == "transcript" and body.get("speaker") == "guest-abc123"]
        self.assertEqual(mine, ["Where is my order?", "It is number one two three."])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "claude-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("claude-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "claude-1", "guest-abcdef")).claims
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
        return "claude-%d" % len(self.started)

    def active(self, room):
        return room == "claude-1"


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
        self.assertEqual((body["room"], body["agent"]), ("claude-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("claude-1", body["identity"]))
        self.assertEqual(len(self.conversations.started), 1)
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "claude-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "claude-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "claude-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "claude-1", "identity": "agent"})[0], 404)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set ANTHROPIC_API_KEY", None)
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
