"""Tests without network or keys: python -m unittest (or pytest).

OpenAI and ElevenLabs are replaced by httpx.MockTransport, and the room by small
fakes."""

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
from llm import LLM, sentences
from voice import Voice, VoiceConfig

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_API_KEY": "sk-test",
    "ELEVENLABS_API_KEY": "xi-test",
    "ELEVENLABS_VOICE_ID": "voice123",
    "ELEVENLABS_STABILITY": "0.8",
    "AGENT_NAME": "Mia",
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


class UtterancesTest(unittest.TestCase):
    def test_one_utterance(self):
        u = agent.Utterances(24000, 500)
        events = [e for e in (u.feed(c) for c in chunks(silence(1) + tone(1.5) + silence(1.5))) if e is not None]
        self.assertEqual(events[0], "start")
        self.assertEqual(len(events), 2)
        self.assertGreater(len(events[1]) / 2 / 24000, 1.5)


class ConfigTest(unittest.TestCase):
    def test_defaults(self):
        c = agent.Config.from_env(ENV)
        self.assertEqual((c.llm.base_url, c.llm.chat_model), ("https://api.openai.com/v1", "gpt-4o-mini"))
        self.assertEqual((c.voice.voice_id, c.voice.model, c.voice.stability, c.voice.similarity),
                         ("voice123", "eleven_flash_v2_5", 0.8, 0.75))
        self.assertEqual(c.name, "Mia")

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_API_KEY"):
            agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET})
        with self.assertRaisesRegex(ValueError, "OPENAI_BASE_URL"):
            agent.Config.from_env({**ENV, "OPENAI_BASE_URL": "ftp://x"})
        with self.assertRaisesRegex(ValueError, "ELEVENLABS_VOICE_ID"):
            agent.Config.from_env({**ENV, "ELEVENLABS_VOICE_ID": ""})
        with self.assertRaisesRegex(ValueError, "ELEVENLABS_STABILITY"):
            agent.Config.from_env({**ENV, "ELEVENLABS_STABILITY": "2"})
        with self.assertRaisesRegex(ValueError, "AGENT_VAD_LEVEL"):
            agent.Config.from_env({**ENV, "AGENT_VAD_LEVEL": "loud"})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env(ENV)
        self.assertNotIn("sk-test", repr(c.llm) + repr(c.voice))
        self.assertNotIn("xi-test", repr(c.voice))


class VoiceTest(unittest.TestCase):
    def test_streamed_pcm(self):
        seen = []
        sound = tone(0.1)

        def elevenlabs(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            # Pieces of odd length: a sample split across two of them.
            return httpx.Response(200, stream=_Pieces([sound[:333], sound[333:]]))

        async def go():
            v = Voice(VoiceConfig.from_env(ENV), transport=httpx.MockTransport(elevenlabs))
            try:
                return await collect(v.stream("Hello there.", previous="Hi."))
            finally:
                await v.close()

        got = asyncio.run(go())
        self.assertEqual(b"".join(got), sound)
        self.assertTrue(all(len(p) % 2 == 0 for p in got))
        r = seen[0]
        self.assertEqual((r.url.host, r.url.path), ("api.elevenlabs.io", "/v1/text-to-speech/voice123/stream"))
        self.assertEqual(r.url.params["output_format"], "pcm_24000")
        self.assertEqual(r.headers["xi-api-key"], "xi-test")
        self.assertNotIn("authorization", r.headers)
        self.assertEqual(json.loads(r.content), {
            "text": "Hello there.", "model_id": "eleven_flash_v2_5",
            "voice_settings": {"stability": 0.8, "similarity_boost": 0.75}, "previous_text": "Hi."})

    def test_first_phrase_has_no_previous_text(self):
        self.assertNotIn("previous_text", Voice(VoiceConfig.from_env(ENV)).request("Hi"))

    def test_error(self):
        async def go():
            v = Voice(VoiceConfig.from_env(ENV), transport=httpx.MockTransport(lambda r: httpx.Response(401, json={"detail": "invalid_api_key"})))
            try:
                await collect(v.stream("Hi"))
            finally:
                await v.close()

        with self.assertRaisesRegex(RuntimeError, "401"):
            asyncio.run(go())


class _Pieces(httpx.AsyncByteStream):
    def __init__(self, parts):
        self.parts = parts

    async def __aiter__(self):
        for p in self.parts:
            yield p


class SentencesTest(unittest.TestCase):
    def test_english(self):
        got = asyncio.run(collect(sentences(pieces("Sure. The price", " is 3.50 dollars today. Bring", " a friend"))))
        self.assertEqual(got, ["Sure. The price is 3.50 dollars today.", "Bring a friend"])

    def test_japanese(self):
        got = asyncio.run(collect(sentences(pieces("今日は晴れです。午後から", "雨が降るかもしれません。傘を"))))
        self.assertEqual(got, ["今日は晴れです。午後から雨が降るかもしれません。", "傘を"])


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))


class FakeAudio:
    """Plays instantly: nothing stays queued."""

    def __init__(self):
        self.pushed = []
        self.queued = 0.0

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass

    def clear(self):
        return 0.0


def openai_server(spoken):
    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": "What time do you open?"})
        if request.url.path == "/v1/chat/completions":
            events = [{"choices": [{"delta": {"content": p}}]} for p in ("We open at nine. ", "On Sundays", " at ten.")]
            body = "".join("data: %s\n\n" % json.dumps(e) for e in events) + "data: [DONE]\n\n"
            return httpx.Response(200, content=body.encode())
        if request.url.path == "/v1/text-to-speech/voice123/stream":
            body = json.loads(request.content)
            spoken.append((body["text"], body.get("previous_text")))
            return httpx.Response(200, content=tone(0.2))
        return httpx.Response(404)
    return handle


class ConverseTest(unittest.TestCase):
    def test_spoken_phrase_by_phrase_with_captions(self):
        spoken = []
        config = agent.Config.from_env(ENV)
        room, audio = FakeRoom(), FakeAudio()
        transport = httpx.MockTransport(openai_server(spoken))

        async def go():
            a = agent.Agent(room, audio, config,  # type: ignore[arg-type]
                            llm=LLM(config.llm, transport=transport), voice=Voice(config.voice, transport=transport))
            await a._converse(tone(1), "guest-abc123")
            await a.close()

        asyncio.run(go())
        self.assertEqual(spoken, [("We open at nine.", None), ("On Sundays at ten.", "We open at nine.")])
        self.assertEqual(sum(len(p) for p in audio.pushed), 2 * len(tone(0.2)))
        states = [b["state"] for t, b in room.sent if t == "agent.state"]
        self.assertEqual(states, ["thinking", "speaking"])
        self.assertEqual([b for t, b in room.sent if t == "agent.character"], [{"name": "Mia"}])
        captions = [b for t, b in room.sent if t == "transcript"]
        self.assertEqual(captions[0], {"segment": "1", "text": "What time do you open?", "final": True, "speaker": "guest-abc123"})
        self.assertEqual([(c["text"], c["final"]) for c in captions[1:]], [
            ("We open at nine.", False), ("We open at nine. On Sundays at ten.", False), ("We open at nine. On Sundays at ten.", True)])

    def test_interrupted_answer_keeps_what_was_heard(self):
        config = agent.Config.from_env(ENV)
        room, audio = FakeRoom(), FakeAudio()
        audio.queued = 60.0  # the second sentence would play a minute later
        transport = httpx.MockTransport(openai_server([]))

        async def go():
            a = agent.Agent(room, audio, config,  # type: ignore[arg-type]
                            llm=LLM(config.llm, transport=transport), voice=Voice(config.voice, transport=transport))
            a._reply = asyncio.create_task(a._answer(tone(1), "guest-abc123"))
            await asyncio.sleep(0.2)
            self.assertEqual(len(a._captions), 2)  # both captions wait for their sentence
            await a._interrupt()
            await asyncio.gather(a._reply, return_exceptions=True)
            self.assertEqual(len(a._captions), 0)
            await a.close()
            return a

        a = asyncio.run(go())
        self.assertEqual(a._history, [{"role": "user", "content": "What time do you open?"}])
        self.assertEqual([b["state"] for t, b in room.sent if t == "agent.state"], ["thinking", "listening"])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "voice-1", "Mia")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("voice-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "voice-1", "guest-abcdef")).claims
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
        return "voice-%d" % len(self.started)

    def active(self, room):
        return room == "voice-1"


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
        self.assertEqual(self.call("/api/token", ["not", "an", "object"])[0], 400)
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"], body["name"]), ("voice-1", "agent", "Mia"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("voice-1", body["identity"]))
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "voice-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "voice-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "voice-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "voice-1", "identity": "agent"})[0], 404)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set ELEVENLABS_API_KEY", None)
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
