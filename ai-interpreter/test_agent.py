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
from speech import Speech, parse_voices, to_wav
from translate import Translator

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
    "OPENAI_TTS_VOICES": "ja=jf_alpha, zh=zf_xiaobei",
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
        self.assertEqual((c.translate.base_url, c.translate.model), ("https://api.example.com/v1", "chat-test"))
        self.assertEqual((c.speech.voice_for("ja"), c.speech.voice_for("en"), c.speech.voice_for("fr")), ("jf_alpha", "alloy", "alloy"))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICES"):
            agent.Config.from_env({**ENV, "OPENAI_TTS_VOICES": "jf_alpha"})
        self.assertEqual(parse_voices(""), {})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env(ENV)
        self.assertNotIn("model-key", repr(c.translate) + repr(c.speech))

    def test_language_of(self):
        self.assertEqual(agent.language_of(Person("a", "A", "ja")), "ja")
        for metadata in ("", "[]", "not json", json.dumps({"language": "xx"})):
            p = Person("a", "A", None)
            p.metadata = metadata
            self.assertIsNone(agent.language_of(p))


class Person:
    def __init__(self, identity, name, language):
        self.identity, self.name = identity, name
        self.metadata = json.dumps({"language": language}) if language else ""


class FakeRoom:
    def __init__(self, people):
        self.participants = people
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


class InterpretTest(unittest.TestCase):
    """Ann speaks English; Ken and Yui read Japanese, Li reads Chinese."""

    def setUp(self):
        self.requests = []
        self.ann = Person("person-aaaaaa", "Ann", "en")
        self.people = [self.ann, Person("person-kkkkkk", "Ken", "ja"), Person("person-yyyyyy", "Yui", "ja"), Person("person-llllll", "Li", "zh")]

    def server(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": "Shall we start with the budget?"})
        if request.url.path == "/v1/audio/speech":
            return httpx.Response(200, content=to_wav(tone(0.3, 22050), 22050))
        if request.url.path == "/v1/chat/completions":
            system = json.loads(request.content)["messages"][0]["content"]
            text = "予算から始めましょうか？" if "into Japanese" in system else "我们先从预算开始吧？"
            return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": text}}]})
        return httpx.Response(404)

    def run_turn(self, speak):
        room, voice = FakeRoom(self.people), FakeVoice()
        config = agent.Config.from_env(ENV)
        transport = httpx.MockTransport(self.server)

        async def go():
            a = agent.Agent(room, voice, config, speak,  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=transport),
                            translator=Translator(config.translate, transport=transport))
            try:
                await a._turned(tone(1), self.ann, "en")  # type: ignore[arg-type]
                await a._turned(tone(1), self.ann, "en")  # type: ignore[arg-type]
            finally:
                await a.close()

        asyncio.run(go())
        return room, voice

    def test_captions_in_each_language(self):
        room, voice = self.run_turn(speak=False)
        stt = [r for r in self.requests if r.url.path.endswith("/transcriptions")][0]
        self.assertIn(b'name="language"\r\n\r\nen', stt.content)
        captions = [(b["language"], b["text"], to) for t, b, to in room.sent if t == "transcript"][:3]
        self.assertEqual(captions, [
            ("en", "Shall we start with the budget?", ["person-aaaaaa"]),
            ("ja", "予算から始めましょうか？", ["person-kkkkkk", "person-yyyyyy"]),
            ("zh", "我们先从预算开始吧？", ["person-llllll"]),
        ])
        first = [b for t, b, _ in room.sent if t == "transcript"][:3]
        self.assertEqual({b["speaker"] for b in first}, {"person-aaaaaa"})
        self.assertEqual(len({b["segment"] for b in first}), 3)
        self.assertEqual(voice.pushed, [])  # captions only
        chats = [json.loads(r.content) for r in self.requests if r.url.path.endswith("/completions")]
        self.assertEqual(len(chats), 4)  # two languages, two utterances
        self.assertIn("from English into Japanese", chats[0]["messages"][0]["content"])
        self.assertEqual(chats[0]["messages"][1]["content"], "Shall we start with the budget?")
        self.assertIn("Ann: Shall we start with the budget?", chats[2]["messages"][1]["content"])  # context

    def test_spoken_with_a_voice_per_language(self):
        room, voice = self.run_turn(speak=True)
        voices = [json.loads(r.content)["voice"] for r in self.requests if r.url.path.endswith("/speech")]
        self.assertEqual(voices[:2], ["jf_alpha", "zf_xiaobei"])
        self.assertEqual(len(voice.pushed), 4)

    def test_an_error_is_logged_and_the_session_goes_on(self):
        room, voice = FakeRoom(self.people), FakeVoice()
        config = agent.Config.from_env(ENV)
        failing = httpx.MockTransport(lambda r: httpx.Response(500, text="down"))

        async def go():
            a = agent.Agent(room, voice, config, False,  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=failing), translator=Translator(config.translate, transport=failing))
            try:
                with self.assertLogs("agent", "ERROR"):
                    await a._turned(tone(1), self.ann, "en")  # type: ignore[arg-type]
            finally:
                await a.close()

        asyncio.run(go())
        self.assertEqual([t for t, _, _ in room.sent if t == "transcript"], [])


class TokenTest(unittest.TestCase):
    def test_interpreter_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "interp-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"], claims["maxResolution"]), ("interp-1", "interpreter", "Interpreter", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_person_token(self):
        claims = decode_token(server.mint_person_token(agent.AccessToken(SECRET), "interp-1", "person-abcdef", "Ken", "ja")).claims
        self.assertEqual((claims["sub"], claims["name"], json.loads(claims["metadata"])), ("person-abcdef", "Ken", {"language": "ja"}))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})

    def test_checks(self):
        self.assertEqual(server.check_language("ja"), "ja")
        for bad in ("JA", "xx", "", None, 1):
            with self.assertRaises(server.Refused):
                server.check_language(bad)
        with self.assertRaises(server.Refused):
            server.check_name("<b>")


class FakeSessions:
    """server.Sessions without the event loop."""

    def __init__(self):
        self.people, self.spoken = {}, {}

    def open(self, speak):
        room = "interp-%d" % (len(self.people) + 1)
        self.people[room], self.spoken[room] = {}, speak
        return room

    def sit(self, room, name, language):
        people = self.people.get(room)
        if people is None:
            raise server.Refused(404, "There is no such session")
        if len(people) >= server.PEOPLE:
            raise server.Refused(409, "This session is full")
        identity = "person-%06d" % (len(people) + 1)
        people[identity] = (name, language)
        return identity

    def seated(self, room, identity):
        return self.people.get(room, {}).get(identity)


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.sessions = FakeSessions()
        handler = server.make_handler(PASSCODE, agent.Config.from_env(ENV), None, self.sessions)  # type: ignore[arg-type]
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
                return res.status, json.loads(res.read()) if path != "/" else res.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read()

    def test_health_and_page(self):
        self.assertEqual(self.call("/healthz")[0], 200)
        status, page = self.call("/")
        self.assertEqual(status, 200)
        self.assertIn(b"@purpleume/rtc", page)

    def test_a_session(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong", "name": "Ann", "language": "en"})[0], 401)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "name": "Ann", "language": "klingon"})[0], 400)
        status, ann = self.call("/api/token", {"passcode": PASSCODE, "name": "Ann", "language": "en", "voice": True})
        self.assertEqual(status, 200)
        self.assertEqual((ann["session"], ann["agent"], self.sessions.spoken["interp-1"]), ("interp-1", "interpreter", True))
        claims = decode_token(ann["token"]).claims
        self.assertEqual((claims["room"], claims["sub"], claims["metadata"]), ("interp-1", ann["identity"], '{"language": "en"}'))
        status, ken = self.call("/api/token", {"passcode": PASSCODE, "name": "Ken", "language": "ja", "session": "interp-1"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(decode_token(ken["token"]).claims["metadata"]), {"language": "ja"})
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "name": "Eve", "language": "ja", "session": "interp-9"})[0], 404)
        for name in ("C", "D"):
            self.call("/api/token", {"passcode": PASSCODE, "name": name, "language": "fr", "session": "interp-1"})
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "name": "E", "language": "fr", "session": "interp-1"})[0], 409)
        # A new token keeps the language the person joined with.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "session": "interp-1", "identity": ken["identity"], "language": "en"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(decode_token(again["token"]).claims["metadata"]), {"language": "ja"})
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "session": "interp-1", "identity": "interpreter"})[0], 404)


if __name__ == "__main__":
    unittest.main()
