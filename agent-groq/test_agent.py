"""Tests without network or keys: python -m unittest (or pytest).

Groq (answers as server-sent events, transcription) and the speech server
are replaced by httpx.MockTransport, and the room by small fakes."""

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
from groq import Groq, GroqConfig, retry_after, sentences
from speech import Speech, SpeechConfig, to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "https://api.groq.com/openai/v1",
    "OPENAI_API_KEY": "gsk_made_up",
    "OPENAI_CHAT_MODEL": "llama-3.3-70b-versatile",
    "OPENAI_STT_MODEL": "whisper-large-v3-turbo",
    "SPEECH_BASE_URL": "http://127.0.0.1:8000/v1",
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


def chat_events(texts) -> bytes:
    """A streamed answer of /chat/completions."""
    events = [{"choices": [{"delta": {"role": "assistant"}}]}] + [{"choices": [{"delta": {"content": t}}]} for t in texts]
    return ("".join("data: %s\n\n" % json.dumps(e) for e in events) + "data: [DONE]\n\n").encode()


def groq_server(answer, seen):
    """A made-up Groq API: ``answer(body) -> list of text pieces``."""
    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, headers={"content-type": "text/event-stream"},
                              content=chat_events(answer(json.loads(request.content))))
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
        self.assertEqual((c.groq.model, c.groq.base_url), ("llama-3.3-70b-versatile", "https://api.groq.com/openai/v1"))
        self.assertEqual((c.speech.stt_url, c.speech.stt_key), ("https://api.groq.com/openai/v1", "gsk_made_up"))
        # The Groq key does not go to another speech server.
        self.assertEqual((c.speech.tts_url, c.speech.tts_key), ("http://127.0.0.1:8000/v1", None))

    def test_one_server_for_everything(self):
        c = agent.Config.from_env({k: v for k, v in ENV.items() if k != "SPEECH_BASE_URL"})
        self.assertEqual((c.speech.tts_url, c.speech.tts_key), ("https://api.groq.com/openai/v1", "gsk_made_up"))

    def test_model_language_and_base_url(self):
        c = GroqConfig.from_env({**ENV, "AGENT_LANGUAGE": "ja", "OPENAI_BASE_URL": "http://127.0.0.1:9/v1/"})
        self.assertEqual(c.base_url, "http://127.0.0.1:9/v1")
        self.assertIn("code ja", c.prompt)

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_API_KEY"):
            agent.Config.from_env({**ENV, "OPENAI_API_KEY": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            agent.Config.from_env({**ENV, "OPENAI_TTS_VOICE": ""})
        with self.assertRaisesRegex(ValueError, "SPEECH_BASE_URL"):
            agent.Config.from_env({**ENV, "SPEECH_BASE_URL": "ftp://x"})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env({**ENV, "SPEECH_API_KEY": "speech-key"})
        self.assertNotIn("gsk_made_up", repr(c.groq) + repr(c.speech))
        self.assertNotIn("speech-key", repr(c.speech))


class GroqTest(unittest.TestCase):
    def test_streamed_answer(self):
        seen = []

        async def go():
            g = Groq(GroqConfig.from_env(ENV), transport=groq_server(lambda body: ["Right! ", "Next: what is a synonym of quick?"], seen))
            try:
                return await collect(g.chat([{"role": "user", "content": "Start the quiz."}]))
            finally:
                await g.close()

        self.assertEqual("".join(asyncio.run(go())), "Right! Next: what is a synonym of quick?")
        request = seen[0]
        self.assertEqual(request.url.path, "/openai/v1/chat/completions")
        self.assertEqual(request.headers["authorization"], "Bearer gsk_made_up")
        body = json.loads(request.content)
        self.assertEqual((body["model"], body["stream"]), ("llama-3.3-70b-versatile", True))
        self.assertEqual(body["messages"][0]["role"], "system")

    def test_rate_limit_is_tried_again(self):
        calls = []

        def handle(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            if len(calls) == 1:
                return httpx.Response(429, headers={"retry-after": "0"}, json={"error": {"message": "rate limit"}})
            return httpx.Response(200, content=chat_events(["Correct."]))

        async def go(transport):
            g = Groq(GroqConfig.from_env(ENV), transport=transport)
            try:
                return await collect(g.chat([{"role": "user", "content": "fast"}]))
            finally:
                await g.close()

        self.assertEqual(asyncio.run(go(httpx.MockTransport(handle))), ["Correct."])
        self.assertEqual(len(calls), 2)
        # A long wait is not waited for: the error goes to the log, and the game goes on.
        long_wait = httpx.MockTransport(lambda r: httpx.Response(429, headers={"retry-after": "60"}, json={}))
        with self.assertRaisesRegex(RuntimeError, "429"):
            asyncio.run(go(long_wait))
        self.assertEqual(retry_after(httpx.Response(429, headers={"retry-after": "soon"})), None)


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
    """Two turns through made-up Groq and speech servers."""

    def test_two_turns(self):
        heard = iter(["Start the quiz.", "Rapid."])
        spoken = []

        def speech_server(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/openai/v1/audio/transcriptions":
                self.assertEqual(request.headers["authorization"], "Bearer gsk_made_up")
                return httpx.Response(200, json={"text": next(heard)})
            if request.url.path == "/v1/audio/speech":
                self.assertNotIn("authorization", request.headers)
                spoken.append(json.loads(request.content)["input"])
                return httpx.Response(200, content=to_wav(tone(0.3, 22050), 22050))
            return httpx.Response(404)

        def answer(body):
            if len(body["messages"]) == 2:
                return ["Here we go. ", "What is a synonym of quick?"]
            return ["Right, rapid is correct."]

        seen = []
        config = agent.Config.from_env(ENV)
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = agent.Agent(room, voice, config,  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=httpx.MockTransport(speech_server)),
                            groq=Groq(config.groq, transport=groq_server(answer, seen)))
            await a._converse(tone(1), "guest-abc123")
            await a._converse(tone(1), "guest-abc123")
            await a.close()

        asyncio.run(go())
        self.assertEqual(spoken, ["Here we go. What is a synonym of quick?", "Right, rapid is correct."])
        self.assertEqual(len(voice.pushed), 2)
        # The second request carries the whole conversation.
        self.assertEqual([m["role"] for m in json.loads(seen[1].content)["messages"]], ["system", "user", "assistant", "user"])
        states = [body["state"] for topic, body in room.sent if topic == "agent.state"]
        self.assertEqual(states, ["thinking", "speaking", "thinking", "speaking"])
        final = [body for topic, body in room.sent if topic == "transcript" and body["final"] and "speaker" not in body]
        self.assertEqual(final[-1]["text"], "Right, rapid is correct.")
        mine = [body["text"] for topic, body in room.sent if topic == "transcript" and body.get("speaker") == "guest-abc123"]
        self.assertEqual(mine, ["Start the quiz.", "Rapid."])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "groq-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("groq-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "groq-1", "guest-abcdef")).claims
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
        return "groq-%d" % len(self.started)

    def active(self, room):
        return room == "groq-1"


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
        self.assertEqual((body["room"], body["agent"]), ("groq-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("groq-1", body["identity"]))
        self.assertEqual(len(self.conversations.started), 1)
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "groq-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "groq-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "groq-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "groq-1", "identity": "agent"})[0], 404)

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
