"""Tests without network or keys: python -m unittest (or pytest).

Ollama and the speech server are replaced by httpx.MockTransport, and the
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
from ollama import Ollama, OllamaConfig, OllamaError, sentences
from speech import Speech, SpeechConfig, to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OLLAMA_MODELS": "llama3.2:3b, qwen2.5:14b",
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
        self.assertEqual(c.ollama.url, "http://127.0.0.1:11434")
        self.assertEqual(c.ollama.models, ("llama3.2:3b", "qwen2.5:14b"))

    def test_missing(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OLLAMA_MODELS"):
            agent.Config.from_env({**ENV, "OLLAMA_MODELS": ""})
        with self.assertRaises(ValueError) as e:
            agent.Config.from_env({**ENV, "OPENAI_TTS_MODEL": "", "OPENAI_TTS_VOICE": ""})
        self.assertIn("OPENAI_TTS_MODEL, OPENAI_TTS_VOICE", str(e.exception))

    def test_key_stays_out_of_repr(self):
        c = SpeechConfig.from_env({**ENV, "OPENAI_API_KEY": "secret-key"})
        self.assertNotIn("secret-key", repr(c))

    def test_pick_only_allowed_models(self):
        c = OllamaConfig.from_env(ENV)
        self.assertEqual(c.pick(None), "llama3.2:3b")
        self.assertEqual(c.pick("qwen2.5:14b"), "qwen2.5:14b")
        with self.assertRaises(ValueError):
            c.pick("some-other-model")


class OllamaTest(unittest.TestCase):
    def test_streamed_chat(self):
        seen = []

        def answer(request: httpx.Request) -> httpx.Response:
            seen.append(json.loads(request.content))
            lines = [
                {"message": {"role": "assistant", "thinking": "hmm"}, "done": False},
                {"message": {"role": "assistant", "content": "Hello"}, "done": False},
                {"message": {"role": "assistant", "content": " there."}, "done": False},
                {"message": {"role": "assistant", "content": ""}, "done": True},
            ]
            return httpx.Response(200, content="\n".join(json.dumps(x) for x in lines).encode())

        async def go():
            o = Ollama("http://127.0.0.1:11434", transport=httpx.MockTransport(answer))
            try:
                return await collect(o.chat("llama3.2:3b", [{"role": "user", "content": "hi"}]))
            finally:
                await o.close()

        self.assertEqual(asyncio.run(go()), ["Hello", " there."])
        self.assertEqual((seen[0]["model"], seen[0]["stream"]), ("llama3.2:3b", True))

    def test_error(self):
        async def go():
            o = Ollama("http://x", transport=httpx.MockTransport(lambda r: httpx.Response(404, json={"error": "model not found"})))
            try:
                await collect(o.chat("nope", []))
            finally:
                await o.close()

        with self.assertRaisesRegex(OllamaError, "model not found"):
            asyncio.run(go())


class SentencesTest(unittest.TestCase):
    def test_english(self):
        got = asyncio.run(collect(sentences(pieces("Sure. The weather", " is fine today. Bring", " an umbrella anyway"))))
        self.assertEqual(got, ["Sure. The weather is fine today.", "Bring an umbrella anyway"])

    def test_a_piece_ending_in_a_short_sentence_and_a_space_keeps_the_space(self):
        got = asyncio.run(collect(sentences(pieces("Here we go. ", "What would you like to talk about today?"))))
        self.assertEqual(got, ["Here we go. What would you like to talk about today?"])
        got = asyncio.run(collect(sentences(pieces("Okay. ", "Yes. ", "Let us begin with the first question."))))
        self.assertEqual(got, ["Okay. Yes. Let us begin with the first question."])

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
    """One utterance through a made-up speech server and a made-up Ollama."""

    def test_answer_is_spoken_sentence_by_sentence(self):
        def speech_server(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/v1/audio/transcriptions":
                return httpx.Response(200, json={"text": "What should I cook tonight?"})
            if request.url.path == "/v1/audio/speech":
                return httpx.Response(200, content=to_wav(tone(0.4, 22050), 22050))
            return httpx.Response(404)

        def ollama_server(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            self.assertEqual(body["messages"][0]["role"], "system")
            self.assertEqual(body["messages"][-1], {"role": "user", "content": "What should I cook tonight?"})
            text = ["How about pasta", " with tomatoes? It takes", " twenty minutes."]
            return httpx.Response(200, content="\n".join(
                json.dumps({"message": {"content": t}, "done": False}) for t in text).encode() + b'\n{"done":true}')

        config = agent.Config.from_env(ENV)
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = agent.Agent(room, voice, config, "llama3.2:3b",  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=httpx.MockTransport(speech_server)),
                            ollama=Ollama(config.ollama.url, transport=httpx.MockTransport(ollama_server)))
            await a._converse(tone(1), "guest-abc123")
            await a.close()
            return a

        a = asyncio.run(go())
        self.assertEqual(len(voice.pushed), 2)  # two sentences, two pieces of speech
        transcripts = [body for topic, body in room.sent if topic == "transcript"]
        self.assertEqual(transcripts[0]["text"], "What should I cook tonight?")
        self.assertEqual(transcripts[0]["speaker"], "guest-abc123")
        self.assertEqual(transcripts[-1], {**transcripts[-1], "text": "How about pasta with tomatoes? It takes twenty minutes.", "final": True})
        self.assertEqual(a._history[-1]["role"], "assistant")
        states = [body["state"] for topic, body in room.sent if topic == "agent.state"]
        self.assertEqual(states, ["thinking", "speaking"])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "ollama-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("ollama-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "ollama-1", "guest-abcdef")).claims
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

    def start(self, model):
        if len(self.started) >= self.limit:
            raise server.Refused(503, "Every agent is busy. Try again in a minute.")
        self.started.append(model)
        return "ollama-%d" % len(self.started)

    def active(self, room):
        return room == "ollama-1"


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
        self.assertEqual(json.loads(self.call("/api/models")[1]), {"models": ["llama3.2:3b", "qwen2.5:14b"]})

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong"})[0], 401)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "model": "mistral"})[0], 400)
        status, body = self.call("/api/token", {"passcode": PASSCODE, "model": "qwen2.5:14b"})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"], body["model"]), ("ollama-1", "agent", "qwen2.5:14b"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("ollama-1", body["identity"]))
        self.assertEqual(self.conversations.started, ["qwen2.5:14b"])
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "ollama-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "ollama-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "ollama-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "ollama-1", "identity": "agent"})[0], 404)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set OLLAMA_MODELS", None)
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
