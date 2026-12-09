"""Tests without network or keys: python -m unittest (or pytest).

The language model, Deepgram and ElevenLabs are replaced by
httpx.MockTransport (answers as server-sent events, a transcript, PCM in
pieces), and the room by small fakes."""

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
from llm import LLM, LLMConfig, sentences
from speech import Speech, SpeechConfig

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "https://llm.example.com/v1",
    "OPENAI_API_KEY": "llm-made-up",
    "OPENAI_CHAT_MODEL": "small-model",
    "DEEPGRAM_API_KEY": "dg-made-up",
    "ELEVENLABS_API_KEY": "el-made-up",
    "ELEVENLABS_VOICE_ID": "voice123",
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


class Providers:
    """Made-up language model, Deepgram and ElevenLabs behind one transport."""

    def __init__(self, heard, answer, pieces=(b"\x01\x00\x02", b"\x00\x03\x00")):
        self.heard, self.answer, self.pieces = iter(heard), answer, pieces
        self.requests = []
        self.transport = httpx.MockTransport(self.handle)

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        host, path = request.url.host, request.url.path
        if host == "llm.example.com" and path == "/v1/chat/completions":
            return httpx.Response(200, content=chat_events(self.answer(json.loads(request.content))))
        if host == "api.deepgram.com" and path == "/v1/listen":
            text = next(self.heard)
            return httpx.Response(200, json={"results": {"channels": [{"alternatives": [{"transcript": text, "confidence": 0.9}]}]}})
        if host == "api.elevenlabs.io" and path.startswith("/v1/text-to-speech/"):
            return httpx.Response(200, stream=Pieces(self.pieces))
        return httpx.Response(404)

    def of(self, host):
        return [r for r in self.requests if r.url.host == host]


class Pieces(httpx.AsyncByteStream):
    def __init__(self, pieces):
        self.pieces = pieces

    async def __aiter__(self):
        for p in self.pieces:
            yield p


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
        self.assertEqual((c.llm.base_url, c.llm.model, c.llm.api_key), ("https://llm.example.com/v1", "small-model", "llm-made-up"))
        s = c.speech
        self.assertEqual((s.deepgram_model, s.elevenlabs_model, s.voice_id, s.language), ("nova-3", "eleven_flash_v2_5", "voice123", None))
        self.assertEqual((s.deepgram_url, s.elevenlabs_url), ("https://api.deepgram.com", "https://api.elevenlabs.io"))

    def test_models_language_and_urls(self):
        c = SpeechConfig.from_env({**ENV, "DEEPGRAM_MODEL": "nova-2", "ELEVENLABS_MODEL_ID": "eleven_multilingual_v2",
                                   "AGENT_LANGUAGE": "ja", "DEEPGRAM_BASE_URL": "http://127.0.0.1:9/"})
        self.assertEqual((c.deepgram_model, c.elevenlabs_model, c.language, c.deepgram_url), ("nova-2", "eleven_multilingual_v2", "ja", "http://127.0.0.1:9"))
        self.assertIn("code ja", LLMConfig.from_env({**ENV, "AGENT_LANGUAGE": "ja"}).prompt)

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "DEEPGRAM_API_KEY, ELEVENLABS_VOICE_ID"):
            agent.Config.from_env({**ENV, "DEEPGRAM_API_KEY": "", "ELEVENLABS_VOICE_ID": ""})
        with self.assertRaisesRegex(ValueError, "ELEVENLABS_BASE_URL"):
            agent.Config.from_env({**ENV, "ELEVENLABS_BASE_URL": "ftp://x"})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env(ENV)
        text = repr(c.llm) + repr(c.speech)
        for key in ("llm-made-up", "dg-made-up", "el-made-up"):
            self.assertNotIn(key, text)


class ProvidersTest(unittest.TestCase):
    def test_deepgram(self):
        p = Providers(["Hello there."], lambda body: [])

        async def go():
            s = Speech(SpeechConfig.from_env({**ENV, "AGENT_LANGUAGE": "en"}), transport=p.transport)
            try:
                return await s.transcribe(tone(0.5), 24000)
            finally:
                await s.close()

        self.assertEqual(asyncio.run(go()), "Hello there.")
        request = p.of("api.deepgram.com")[0]
        self.assertEqual(request.headers["authorization"], "Token dg-made-up")
        self.assertEqual(request.headers["content-type"], "audio/wav")
        self.assertEqual(dict(request.url.params), {"model": "nova-3", "smart_format": "true", "language": "en"})
        self.assertEqual(request.content[:4], b"RIFF")

    def test_elevenlabs_streams_whole_samples(self):
        p = Providers([], lambda body: [])  # 3 bytes, then 3 bytes: a sample split in two

        async def go():
            s = Speech(SpeechConfig.from_env(ENV), transport=p.transport)
            try:
                return [x async for x in s.speak("Hi.", 24000)]
            finally:
                await s.close()

        self.assertEqual(asyncio.run(go()), [b"\x01\x00", b"\x02\x00\x03\x00"])
        request = p.of("api.elevenlabs.io")[0]
        self.assertEqual(request.url.path, "/v1/text-to-speech/voice123/stream")
        self.assertEqual(request.url.params["output_format"], "pcm_24000")
        self.assertEqual(request.headers["xi-api-key"], "el-made-up")
        self.assertEqual(json.loads(request.content), {"text": "Hi.", "model_id": "eleven_flash_v2_5"})

    def test_errors(self):
        failing = httpx.MockTransport(lambda r: httpx.Response(401, json={"detail": "invalid key"}))

        async def go(call):
            s = Speech(SpeechConfig.from_env(ENV), transport=failing)
            try:
                return await call(s)
            finally:
                await s.close()

        with self.assertRaisesRegex(RuntimeError, "Deepgram 401"):
            asyncio.run(go(lambda s: s.transcribe(tone(0.1), 24000)))
        with self.assertRaisesRegex(RuntimeError, "ElevenLabs 401"):
            asyncio.run(go(lambda s: anext(s.speak("Hi.", 24000))))
        with self.assertRaisesRegex(ValueError, "ElevenLabs sends PCM"):
            asyncio.run(go(lambda s: anext(s.speak("Hi.", 48000))))

    def test_language_model(self):
        p = Providers([], lambda body: ["Sure. ", "It is sunny."])

        async def go():
            m = LLM(LLMConfig.from_env(ENV), transport=p.transport)
            try:
                return await collect(m.chat([{"role": "user", "content": "Weather?"}]))
            finally:
                await m.close()

        self.assertEqual("".join(asyncio.run(go())), "Sure. It is sunny.")
        request = p.of("llm.example.com")[0]
        self.assertEqual(request.headers["authorization"], "Bearer llm-made-up")
        body = json.loads(request.content)
        self.assertEqual((body["model"], body["stream"], body["messages"][0]["role"]), ("small-model", True, "system"))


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
    """Two turns through the made-up model, Deepgram and ElevenLabs."""

    def test_two_turns(self):
        def answer(body):
            if len(body["messages"]) == 2:
                return ["Hello! ", "How can I help you today?"]
            return ["It is sunny in Paris."]

        p = Providers(["Hi there.", "What is the weather in Paris?"], answer)
        config = agent.Config.from_env(ENV)
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = agent.Agent(room, voice, config,  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=p.transport), llm=LLM(config.llm, transport=p.transport))
            await a._converse(tone(1), "guest-abc123")
            await a._converse(tone(1), "guest-abc123")
            await a.close()

        asyncio.run(go())
        spoken = [json.loads(r.content)["text"] for r in p.of("api.elevenlabs.io")]
        self.assertEqual(spoken, ["Hello! How can I help you today?", "It is sunny in Paris."])
        # Each sentence arrives in pieces and is pushed as it comes.
        self.assertEqual(voice.pushed, [b"\x01\x00", b"\x02\x00\x03\x00"] * 2)
        self.assertEqual([m["role"] for m in json.loads(p.of("llm.example.com")[1].content)["messages"]],
                         ["system", "user", "assistant", "user"])
        states = [body["state"] for topic, body in room.sent if topic == "agent.state"]
        self.assertEqual(states, ["thinking", "speaking", "thinking", "speaking"])
        final = [body for topic, body in room.sent if topic == "transcript" and body["final"] and "speaker" not in body]
        self.assertEqual(final[-1]["text"], "It is sunny in Paris.")
        mine = [body["text"] for topic, body in room.sent if topic == "transcript" and body.get("speaker") == "guest-abc123"]
        self.assertEqual(mine, ["Hi there.", "What is the weather in Paris?"])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "voice-1")).claims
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

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong"})[0], 401)
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"]), ("voice-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("voice-1", body["identity"]))
        self.assertEqual(len(self.conversations.started), 1)
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "voice-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "voice-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "voice-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "voice-1", "identity": "agent"})[0], 404)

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
