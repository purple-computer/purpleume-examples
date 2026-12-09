"""Tests without network or keys: python -m unittest (or pytest).

The model and the speech server are replaced by httpx.MockTransport, and the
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
from partner import Partner, Practice, parse_answer
from speech import Speech, to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "https://api.example.com/v1",
    "OPENAI_API_KEY": "model-key",
    "OPENAI_CHAT_MODEL": "chat-test",
    "OPENAI_STT_MODEL": "whisper-test",
    "OPENAI_TTS_MODEL": "tts-test",
    "OPENAI_TTS_VOICE": "alloy",
}


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 24000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 24000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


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
        self.assertEqual((c.partner.base_url, c.partner.model), ("https://api.example.com/v1", "chat-test"))
        self.assertEqual((c.speech.base_url, c.speech.api_key, c.speech.language), ("https://api.example.com/v1", "model-key", "en"))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            agent.Config.from_env({**ENV, "OPENAI_TTS_VOICE": ""})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env(ENV)
        self.assertNotIn("model-key", repr(c.partner) + repr(c.speech))


class PracticeTest(unittest.TestCase):
    def test_levels_and_topics(self):
        self.assertEqual(Practice("beginner", "travel").speed, 0.85)
        self.assertEqual(Practice("advanced", "food").speed, 1.1)
        self.assertIn("travel", Practice("beginner", "travel").opening)
        self.assertIn("beginner", Practice("beginner", "travel").prompt())
        with self.assertRaisesRegex(ValueError, "level"):
            Practice("expert", "free")
        with self.assertRaisesRegex(ValueError, "topic"):
            Practice("beginner", "politics")

    def test_parse_answer(self):
        self.assertEqual(parse_answer('{"reply": "Nice! Why?", "tip": "Say: I went."}'), ("Nice! Why?", "Say: I went."))
        self.assertEqual(parse_answer('```json\n{"reply": "Nice!", "tip": ""}\n```'), ("Nice!", ""))
        self.assertEqual(parse_answer("Nice! Why?"), ("Nice! Why?", ""))  # no JSON: spoken, no tip
        self.assertEqual(parse_answer('["Nice"]'), ('["Nice"]', ""))
        self.assertEqual(parse_answer('{"reply": 3}'), ("", ""))


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload), to))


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
    def setUp(self):
        self.requests = []

    def server(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": "Yesterday I goed to the beach."})
        if request.url.path == "/v1/audio/speech":
            return httpx.Response(200, content=to_wav(tone(0.3, 22050), 22050))
        if request.url.path == "/v1/chat/completions":
            content = json.dumps({"reply": "The beach sounds lovely. Did you swim?", "tip": "Say 'I went', not 'I goed'."})
            return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": content}}]})
        return httpx.Response(404)

    def make(self, room, voice, practice):
        config = agent.Config.from_env(ENV)
        transport = httpx.MockTransport(self.server)
        return agent.Agent(room, voice, config, practice,  # type: ignore[arg-type]
                           speech=Speech(config.speech, transport=transport),
                           partner=Partner(config.partner, practice, transport=transport))

    def test_reply_spoken_and_tip_shown(self):
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = self.make(room, voice, Practice("beginner", "travel"))
            try:
                await a._open()
                await a._converse(tone(1), "guest-abc123")
            finally:
                await a.close()

        asyncio.run(go())
        stt = [r for r in self.requests if r.url.path.endswith("/transcriptions")][0]
        self.assertIn(b'name="language"\r\n\r\nen', stt.content)
        speech = [json.loads(r.content) for r in self.requests if r.url.path.endswith("/speech")]
        self.assertEqual([s["speed"] for s in speech], [0.85] * len(speech))  # the beginner's speed
        self.assertEqual(speech[0]["input"], "Hi!")
        chat = json.loads([r for r in self.requests if r.url.path.endswith("/completions")][0].content)
        self.assertIn("beginner", chat["messages"][0]["content"])
        self.assertEqual(chat["messages"][1], {"role": "assistant", "content": Practice("beginner", "travel").opening})
        self.assertEqual(chat["messages"][-1], {"role": "user", "content": "Yesterday I goed to the beach."})
        tips = [(b, to) for t, b, to in room.sent if t == "coach.tip"]
        self.assertEqual(tips, [({"said": "Yesterday I goed to the beach.", "tip": "Say 'I went', not 'I goed'."}, ["guest-abc123"])])
        final = [b["text"] for t, b, _ in room.sent if t == "transcript" and b["final"] and "speaker" not in b]
        self.assertEqual(final, [Practice("beginner", "travel").opening, "The beach sounds lovely. Did you swim?"])
        self.assertNotIn("goed", " ".join(s["input"] for s in speech))  # the tip is never spoken

    def test_model_error(self):
        room, voice = FakeRoom(), FakeVoice()
        practice = Practice()
        config = agent.Config.from_env(ENV)

        async def go():
            p = Partner(config.partner, practice, transport=httpx.MockTransport(lambda r: httpx.Response(401, json={"error": "bad key"})))
            try:
                await p.answer("hello")
            finally:
                await p.close()

        with self.assertRaisesRegex(RuntimeError, "401"):
            asyncio.run(go())


class TokenTest(unittest.TestCase):
    def test_partner_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "english-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("english-1", "partner", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "english-1", "guest-abcdef")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)


class FakeConversations:
    def __init__(self):
        self.started = []

    def start(self, practice):
        self.started.append(practice)
        return "english-%d" % len(self.started)

    def active(self, room):
        return room == "english-1"


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.conversations = FakeConversations()
        handler = server.make_handler(PASSCODE, agent.Config.from_env(ENV), None, self.conversations)  # type: ignore[arg-type]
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
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "level": "expert"})[0], 400)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "topic": "<b>"})[0], 400)
        status, body = self.call("/api/token", {"passcode": PASSCODE, "level": "beginner", "topic": "food"})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"], body["level"], body["topic"]), ("english-1", "partner", "beginner", "food"))
        self.assertEqual(self.conversations.started, [Practice("beginner", "food")])
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("english-1", body["identity"]))
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "english-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(len(self.conversations.started), 1)  # no second partner
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "english-9", "identity": body["identity"]})[0], 404)


if __name__ == "__main__":
    unittest.main()
