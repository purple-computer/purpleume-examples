"""Tests without network or keys: python -m unittest (or pytest).

A made-up OpenAI-compatible server runs on 127.0.0.1 for the model and the
speech, and the room is replaced by small fakes."""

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
from typing import Any, Dict, List

from purpleume import decode_token

import agent
import server
from desk import Desk, keep_last_turns
from speech import to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 24000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 24000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


def tool_call(name: str, arguments: Dict[str, Any], n: int) -> Dict[str, Any]:
    return {"id": "call_%d" % n, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}


def model_answer(body: Dict[str, Any]) -> Dict[str, Any]:
    """A scripted model: it calls the tools and hand-offs a real one would."""
    messages: List[Dict[str, Any]] = body["messages"]
    tools = [t["function"]["name"] for t in body.get("tools") or []]
    last_user = max(i for i, m in enumerate(messages) if m["role"] == "user")
    asked = str(messages[last_user]["content"]).lower()
    called = [c["function"]["name"] for m in messages[last_user:] for c in m.get("tool_calls") or []]
    results = [str(m["content"]) for m in messages[last_user:] if m["role"] == "tool"]
    message: Dict[str, Any] = {"role": "assistant", "content": None}
    if "invoice" in asked and "transfer_to_billing" in tools and "transfer_to_billing" not in called:
        message["tool_calls"] = [tool_call("transfer_to_billing", {}, len(messages))]
    elif "invoice" in asked and "invoice" in tools and "invoice" not in called:
        message["tool_calls"] = [tool_call("invoice", {"order_number": "1001"}, len(messages))]
    elif "where" in asked and "order_status" in tools and "order_status" not in called:
        message["tool_calls"] = [tool_call("order_status", {"order_number": "1001"}, len(messages))]
    elif results:
        message["content"] = "Here is what I found. " + results[-1]
    else:
        message["content"] = "Hello. How can I help?"
    return {
        "id": "chatcmpl-1", "object": "chat.completion", "created": 0, "model": body["model"],
        "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }


class FakeOpenAI:
    """/v1/chat/completions, /v1/audio/transcriptions and /v1/audio/speech."""

    def __init__(self) -> None:
        self.heard: List[str] = []  # what the speech-to-text model returns, in order
        self.requests: List[Dict[str, Any]] = []
        self.spoken: List[str] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                fake.authorization = self.headers.get("authorization")
                if self.path == "/v1/chat/completions":
                    request = json.loads(body)
                    fake.requests.append(request)
                    self.reply(200, "application/json", json.dumps(model_answer(request)).encode())
                elif self.path == "/v1/audio/transcriptions":
                    self.reply(200, "application/json", json.dumps({"text": fake.heard.pop(0)}).encode())
                elif self.path == "/v1/audio/speech":
                    fake.spoken.append(json.loads(body)["input"])
                    self.reply(200, "audio/wav", to_wav(tone(0.3, 22050), 22050))
                else:
                    self.reply(404, "application/json", b"{}")

            def reply(self, status: int, kind: str, data: bytes) -> None:
                self.send_response(status)
                self.send_header("content-type", kind)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, format: str, *args: object) -> None:
                pass

        self.authorization = None
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base_url = "http://127.0.0.1:%d/v1" % self.httpd.server_address[1]

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


def env(base_url: str) -> Dict[str, str]:
    return {
        "PURPLEUME_API_SECRET": SECRET,
        "OPENAI_BASE_URL": base_url,
        "OPENAI_API_KEY": "model-key",
        "OPENAI_CHAT_MODEL": "gpt-test",
        "OPENAI_STT_MODEL": "whisper-test",
        "OPENAI_TTS_MODEL": "tts-test",
        "OPENAI_TTS_VOICE": "alloy",
    }


ENV = env("https://api.example.com/v1")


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
        self.assertEqual((c.desk.base_url, c.desk.model), ("https://api.example.com/v1", "gpt-test"))
        self.assertEqual((c.speech.base_url, c.speech.api_key, c.speech.voice), ("https://api.example.com/v1", "model-key", "alloy"))

    def test_speech_server_of_its_own(self):
        c = agent.Config.from_env({**ENV, "SPEECH_BASE_URL": "http://127.0.0.1:8001/v1"})
        self.assertEqual((c.speech.base_url, c.speech.api_key), ("http://127.0.0.1:8001/v1", None))  # the model key stays

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "complete API key"):
            agent.Config.from_env({**ENV, "PURPLEUME_API_SECRET": "pum_sk_x"})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            agent.Config.from_env({**ENV, "OPENAI_TTS_VOICE": ""})
        with self.assertRaisesRegex(ValueError, "AGENT_VAD_LEVEL"):
            agent.Config.from_env({**ENV, "AGENT_VAD_LEVEL": "loud"})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env(ENV)
        self.assertNotIn("model-key", repr(c.desk) + repr(c.speech))

    def test_sentences(self):
        self.assertEqual(agent.sentences("Sure. Order 1001 is on its way! Anything else?"),
                         ["Sure.", "Order 1001 is on its way!", "Anything else?"])

    def test_history_keeps_tool_calls_with_their_results(self):
        items = [{"role": "user", "content": "1"}, {"type": "function_call"}, {"type": "function_call_output"},
                 {"role": "user", "content": "2"}, {"role": "assistant", "content": "ok"}]
        self.assertEqual(keep_last_turns(items, 1), items[3:])
        self.assertEqual(keep_last_turns(items, 5), items)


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
    """Two turns through the Agents SDK against the made-up server: a tool call
    at the front desk, then a hand-off to Billing and its own tool."""

    def setUp(self):
        self.fake = FakeOpenAI()
        self.addCleanup(self.fake.close)

    def test_tools_and_handoff(self):
        self.fake.heard = ["Where is my order 1001?", "And what is on the invoice?"]
        config = agent.Config.from_env(env(self.fake.base_url))
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = agent.Agent(room, voice, config)  # type: ignore[arg-type]
            try:
                await a._converse(tone(1), "guest-abc123")
                await a._converse(tone(1), "guest-abc123")
            finally:
                await a.close()
            return a

        a = asyncio.run(go())
        self.assertEqual(self.fake.authorization, "Bearer model-key")
        # Turn one: order_status ran in this process, and its result was spoken.
        self.assertEqual(self.fake.spoken[:2], ["Here is what I found.", "Order 1001 is shipped on Monday and arrives on Thursday."])
        # Turn two: the front desk handed off, and Billing looked up the invoice.
        self.assertEqual(a.desk.current.name, "Billing")
        self.assertEqual([b for t, b in room.sent if t == "agent.handoff"], [{"agent": "Billing"}])
        self.assertEqual(self.fake.spoken[-1], "The invoice of order 1001 is $42.00, paid by card.")
        self.assertEqual(len(voice.pushed), 4)
        self.assertEqual([r["model"] for r in self.fake.requests], ["gpt-test"] * len(self.fake.requests))
        final = [b for t, b in room.sent if t == "transcript" and b["final"] and "speaker" not in b]
        self.assertEqual(final[-1]["text"], "Here is what I found. The invoice of order 1001 is $42.00, paid by card.")
        callers = [b["text"] for t, b in room.sent if t == "transcript" and b.get("speaker") == "guest-abc123"]
        self.assertEqual(callers, ["Where is my order 1001?", "And what is on the invoice?"])
        states = [b["state"] for t, b in room.sent if t == "agent.state"]
        self.assertEqual(states, ["thinking", "speaking", "thinking", "speaking"])

    def test_the_next_turn_starts_with_the_agent_that_has_the_caller(self):
        self.fake.heard = []
        config = agent.Config.from_env(env(self.fake.base_url))

        async def go():
            d = Desk(config.desk)
            try:
                await d.reply("What is on the invoice of order 1001?")
                await d.reply("Thanks")
            finally:
                await d.close()

        asyncio.run(go())
        last_tools = [t["function"]["name"] for t in self.fake.requests[-1].get("tools") or []]
        self.assertIn("invoice", last_tools)  # Billing answered the second turn too
        self.assertIn("transfer_to_front_desk", last_tools)

    def test_model_error(self):
        config = agent.Config.from_env(env(self.fake.base_url.replace("/v1", "/missing")))

        async def go():
            d = Desk(config.desk)
            try:
                await d.reply("hello")
            finally:
                await d.close()

        with self.assertRaises(Exception):
            asyncio.run(go())


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "desk-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("desk-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "desk-1", "guest-abcdef")).claims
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
        return "desk-%d" % len(self.started)

    def active(self, room):
        return room == "desk-1"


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
        self.assertEqual(self.call("/.env")[0], 404)

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong"})[0], 401)
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"]), ("desk-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("desk-1", body["identity"]))
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same call, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "desk-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "desk-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "desk-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "desk-1", "identity": "agent"})[0], 404)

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
