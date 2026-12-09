"""Tests without network or keys: python -m unittest (or pytest).

The speech and language model server is replaced by httpx.MockTransport, and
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
from purpleume import decode_token, rtc

import server
import tutor
from llm import LLMConfig, OpenAICompatible, parse_json, to_wav
from voice import Utterances, send

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_STT_MODEL": "whisper",
    "OPENAI_CHAT_MODEL": "chat",
    "OPENAI_TTS_MODEL": "tts",
    "OPENAI_TTS_VOICE": "jf_alpha",
}


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 24000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 24000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class FakeRoom:
    state = "connected"

    def __init__(self, refuse_first: int = 0):
        self.sent = []
        self.refuse = refuse_first

    async def send_message(self, payload, *, topic=None, to=None):
        if self.refuse:
            self.refuse -= 1
            raise rtc.RTCError("not_connected", "messages are not connected")
        self.sent.append((topic, json.loads(payload), list(to) if to else None))

    def on(self, topic):
        return [(body, to) for t, body, to in self.sent if t == topic]


class FakeVoice:
    def __init__(self):
        self.pushed = []

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass

    def clear(self):
        return 0.0


def fake_server(log, said="きのう、えいがを見ました。", correction=None):
    """A speech and language model server: what the learner said, an answer, a correction, a tone."""
    def handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/audio/transcriptions"):
            log.append(("stt", request.content))
            return httpx.Response(200, json={"text": said})
        if path.endswith("/chat/completions"):
            body = json.loads(request.content)
            log.append(("chat", body))
            system = body["messages"][0]["content"]
            if "JSON" in system:
                answer = correction if correction is not None else json.dumps({
                    "corrected": "きのう、映画を見ました。", "reason": "映画 is usually written in kanji.",
                    "words": [{"word": "映画", "reading": "えいが"}, {"word": 1, "reading": "x"}]})
            else:
                answer = "いいですね。何の映画を見ましたか。"
            return httpx.Response(200, json={"choices": [{"message": {"content": answer}}]})
        if path.endswith("/audio/speech"):
            log.append(("tts", json.loads(request.content)))
            return httpx.Response(200, content=to_wav(tone(0.5), 24000), headers={"content-type": "audio/wav"})
        return httpx.Response(404)
    return httpx.MockTransport(handle)


def message(identity, topic, body):
    return rtc.Message(payload=json.dumps(body), topic=topic, sender=rtc.MessageSender(sid="PA_x", identity=identity),
                       sent_at=datetime.datetime.now(datetime.timezone.utc))


class UtterancesTest(unittest.TestCase):
    def test_one_utterance(self):
        u = Utterances(24000, 500)
        events = [e for e in (u.feed(c) for c in chunks(silence(1) + tone(1.5) + silence(1.5))) if e is not None]
        self.assertEqual(events[0], "start")
        self.assertEqual(len(events), 2)
        self.assertGreater(len(events[1]) / 2 / 24000, 1.5)

    def test_a_short_pause_does_not_end_the_turn(self):
        u = Utterances(24000, 500)
        events = [e for e in (u.feed(c) for c in chunks(tone(1) + silence(0.6) + tone(1) + silence(1.5))) if e is not None]
        self.assertEqual(len(events), 2)  # "start" and one utterance with both parts


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = tutor.Config.from_env(ENV)
        self.assertEqual((c.llm.base_url, c.llm.tts_voice, c.level), ("http://127.0.0.1:8000/v1", "jf_alpha", 500))
        self.assertNotIn(SECRET, repr(c.llm))

    def test_names_what_is_missing(self):
        with self.assertRaisesRegex(ValueError, "OPENAI_STT_MODEL, OPENAI_TTS_VOICE"):
            tutor.Config.from_env({k: v for k, v in ENV.items() if k not in ("OPENAI_STT_MODEL", "OPENAI_TTS_VOICE")})
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            tutor.Config.from_env({**ENV, "PURPLEUME_API_SECRET": "pum_sk_short"})
        with self.assertRaisesRegex(ValueError, "https://"):
            tutor.Config.from_env({**ENV, "OPENAI_BASE_URL": "ftp://x"})


class CorrectionTest(unittest.TestCase):
    def test_parse_json_in_a_fence(self):
        self.assertEqual(parse_json('```json\n{"corrected": "はい"}\n```'), {"corrected": "はい"})
        with self.assertRaises(ValueError):
            parse_json("no json here")

    def test_checked_and_trimmed(self):
        c = tutor.check_correction({"corrected": "x" * 500, "reason": 5, "words": [{"word": "犬", "reading": "いぬ"}] * 5}, "y")
        self.assertEqual(len(c["corrected"]), 300)
        self.assertEqual(c["reason"], "")
        self.assertEqual(len(c["words"]), 3)

    def test_nothing_to_show(self):
        self.assertIsNone(tutor.check_correction({"corrected": "はい。", "words": []}, "はい。"))
        self.assertIsNone(tutor.check_correction({"reason": "x"}, "はい。"))


class TutorTest(unittest.IsolatedAsyncioTestCase):
    async def make(self, level="beginner", **kw):
        self.log = []
        self.room, self.voice = FakeRoom(), FakeVoice()
        config = tutor.Config.from_env(ENV)
        llm = OpenAICompatible(config.llm, transport=fake_server(self.log, **kw))
        return tutor.Tutor(self.room, self.voice, config, tutor.Lesson("learner-abc123", level, "en"), llm=llm)

    async def test_a_turn_answers_and_corrects_separately(self):
        t = await self.make()
        await t._answer(tone(1))
        await asyncio.gather(*t._corrections)
        stt = [x for kind, x in self.log if kind == "stt"]
        self.assertIn(b'name="language"\r\n\r\nja', stt[0])
        # Two prompts: the conversation (no correcting) and the correction.
        talk, correct = [b for kind, b in self.log if kind == "chat"]
        self.assertIn("Never correct the learner", talk["messages"][0]["content"])
        self.assertIn("beginner", talk["messages"][0]["content"])
        self.assertEqual(talk["messages"][-1], {"role": "user", "content": "きのう、えいがを見ました。"})
        self.assertIn("English", correct["messages"][0]["content"])
        # The captions: the learner's words, then the tutor's answer.
        captions = [(b["text"], b.get("speaker")) for b, _ in self.room.on("transcript")]
        self.assertEqual(captions, [("きのう、えいがを見ました。", "learner-abc123"), ("いいですね。何の映画を見ましたか。", None)])
        # The correction goes to the learner only, with the bad word dropped.
        (body, to), = self.room.on("corrections")
        self.assertEqual(to, ["learner-abc123"])
        self.assertEqual(body["corrected"], "きのう、映画を見ました。")
        self.assertEqual(body["words"], [{"word": "映画", "reading": "えいが"}])
        # A beginner hears slower speech.
        tts = [b for kind, b in self.log if kind == "tts"]
        self.assertEqual(tts[0]["speed"], 0.85)
        self.assertEqual(len(self.voice.pushed), 1)

    async def test_no_correction_when_the_sentence_was_natural(self):
        t = await self.make(level="advanced", correction=json.dumps({"corrected": "きのう、えいがを見ました。", "words": []}))
        await t._answer(tone(1))
        await asyncio.gather(*t._corrections)
        self.assertEqual(self.room.on("corrections"), [])
        self.assertNotIn("speed", [b for kind, b in self.log if kind == "tts"][0])  # normal speed

    async def test_a_broken_correction_does_not_stop_the_lesson(self):
        t = await self.make(correction="Sorry, I cannot do that.")
        await t._answer(tone(1))
        await asyncio.gather(*t._corrections)
        self.assertEqual(self.room.on("corrections"), [])
        self.assertEqual(len(self.room.on("transcript")), 2)

    async def test_repeat_and_slow_from_the_learner_only(self):
        t = await self.make()
        await t._say("こんにちは。")
        t.on_message(message("someone-else", "tutor.control", {"action": "slow"}))
        self.assertFalse(t.slow)
        t.on_message(message("learner-abc123", "tutor.control", {"action": "repeat"}))
        await t._reply
        self.assertEqual(self.voice.pushed[0], self.voice.pushed[1])  # the same sound again, no new request
        self.assertEqual(len([1 for kind, _ in self.log if kind == "tts"]), 1)
        t.on_message(message("learner-abc123", "tutor.control", {"action": "slow"}))
        self.assertTrue(t.slow)
        self.assertEqual(t.speed, 0.68)
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        self.assertEqual(self.room.on("tutor.speed"), [({"speed": 0.68}, ["learner-abc123"])])
        t.on_message(message("learner-abc123", "tutor.control", "not an object"))  # ignored
        await t.close()

    async def test_listens_to_the_learner_only(self):
        t = await self.make()

        class Track:
            def __init__(self, identity):
                self.participant = type("P", (), {"identity": identity})()
        t.offer(Track("someone-else"))
        t.offer(Track("learner-abc123"))
        self.assertEqual(t.tracks.qsize(), 1)


class SendTest(unittest.IsolatedAsyncioTestCase):
    async def test_tries_again_while_messages_open(self):
        room = FakeRoom(refuse_first=2)
        self.assertTrue(await send(room, "{}", "x"))
        self.assertEqual(len(room.sent), 1)


class TokenTest(unittest.TestCase):
    def setUp(self):
        self.config = tutor.Config.from_env(ENV)

    def test_tutor_grants(self):
        claims = decode_token(tutor.mint_token(tutor.AccessToken(SECRET), "lesson-1")).claims
        self.assertEqual(claims["sub"], "tutor")
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})
        self.assertEqual(claims["maxResolution"], "audio")

    def test_learner_grants(self):
        claims = decode_token(server.mint_learner_token(tutor.AccessToken(SECRET), "lesson-1", "learner-abc123")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})
        self.assertEqual(claims["maxResolution"], "audio")

    def test_passcode_and_settings(self):
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            server.token_response({"passcode": "nope"}, PASSCODE, self.config, None, None)
        with self.assertRaisesRegex(server.Refused, "12 or more"):
            server.check_passcode("short", "short")
        lessons = StubLessons()
        with self.assertRaisesRegex(server.Refused, "level"):
            server.token_response({"passcode": PASSCODE, "level": "expert", "explain": "en"}, PASSCODE, self.config, None, lessons)
        with self.assertRaisesRegex(server.Refused, "explain"):
            server.token_response({"passcode": PASSCODE, "level": "beginner", "explain": "fr"}, PASSCODE, self.config, None, lessons)

    def test_a_lesson_and_a_new_token_for_it(self):
        lessons = StubLessons()
        res = server.token_response({"passcode": PASSCODE, "level": "intermediate", "explain": "ko"}, PASSCODE, self.config, None, lessons)
        self.assertEqual((res["room"], res["identity"], res["tutor"]), ("lesson-1", "learner-000001", "tutor"))
        self.assertEqual(lessons.started, [("intermediate", "ko")])
        again = server.token_response({"passcode": PASSCODE, "room": "lesson-1", "identity": "learner-000001"}, PASSCODE, self.config, None, lessons)
        self.assertEqual(decode_token(again["token"]).claims["sub"], "learner-000001")
        with self.assertRaisesRegex(server.Refused, "ended"):  # somebody else's identity
            server.token_response({"passcode": PASSCODE, "room": "lesson-1", "identity": "learner-999999"}, PASSCODE, self.config, None, lessons)


class StubLessons:
    def __init__(self):
        self.started = []

    def start(self, level, explain):
        self.started.append((level, explain))
        return "lesson-1", "learner-000001"

    def learner(self, room):
        return "learner-000001" if room == "lesson-1" else None


class HTTPTest(unittest.TestCase):
    def setUp(self):
        handler = server.make_handler(PASSCODE, None, "Set PURPLEUME_API_SECRET", None)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def post(self, body):
        req = urllib.request.Request(self.base + "/api/token", data=json.dumps(body).encode(),
                                     headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_healthz_and_page(self):
        with urllib.request.urlopen(self.base + "/healthz", timeout=5) as res:
            self.assertEqual(res.status, 200)
        with urllib.request.urlopen(self.base + "/", timeout=5) as res:
            self.assertIn(b"@purpleume/rtc", res.read())

    def test_token_answers(self):
        self.assertEqual(self.post({"passcode": "nope"})[0], 401)
        self.assertEqual(self.post({"passcode": PASSCODE}), (503, {"error": "Set PURPLEUME_API_SECRET"}))
        self.assertEqual(self.post(["not", "an", "object"])[0], 400)


if __name__ == "__main__":
    unittest.main()
