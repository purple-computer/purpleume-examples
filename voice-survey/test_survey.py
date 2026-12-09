"""Tests without network: pytest (or python -m unittest)."""

from __future__ import annotations

import array
import asyncio
import base64
import json
import math
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

import httpx
from purpleume import AccessToken, decode_token

import agent
import results
import server
import speech
from survey import Extractor, Store, Survey, Unclear, parse_answer

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
HERE = os.path.dirname(os.path.abspath(__file__))
SURVEY = Survey.load(os.path.join(HERE, "survey.json"))
Q = {q.id: q for q in SURVEY.questions}


def tone(seconds: float, level: int = 8000, rate: int = 24000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


class ParseTest(unittest.TestCase):
    def test_rating(self):
        self.assertEqual(parse_answer(Q["rating"], "I'd say four."), 4)
        self.assertEqual(parse_answer(Q["rating"], "5"), 5)
        for bad in ("seven", "4.5", "", "pretty good"):
            with self.assertRaises(Unclear, msg=bad):
                parse_answer(Q["rating"], bad)

    def test_choice(self):
        self.assertEqual(parse_answer(Q["channel"], "Mostly CHAT, it was the fastest"), "chat")
        with self.assertRaises(Unclear):
            parse_answer(Q["channel"], "email and chat")  # two choices: ask again
        with self.assertRaises(Unclear):
            parse_answer(Q["channel"], "emailing")  # whole words only

    def test_yes_no(self):
        self.assertIs(parse_answer(Q["recommend"], "Yeah, sure."), True)
        self.assertIs(parse_answer(Q["recommend"], "Not really"), False)
        with self.assertRaises(Unclear):
            parse_answer(Q["recommend"], "maybe")

    def test_number(self):
        self.assertEqual(parse_answer(Q["seats"], "about twelve people"), 12)
        self.assertEqual(parse_answer(Q["seats"], "We are 35"), 35)
        self.assertEqual(parse_answer(Q["seats"], "nobody yet"), 0)
        with self.assertRaises(Unclear):
            parse_answer(Q["seats"], "-3")  # below the minimum

    def test_text(self):
        self.assertEqual(parse_answer(Q["improve"], "  Faster setup "), "Faster setup")

    def test_survey_errors(self):
        for raw, msg in (
            ({"questions": []}, "questions"),
            ({"questions": [{"id": "a", "type": "scale", "text": "?"}]}, "type"),
            ({"questions": [{"id": "a", "type": "choice", "text": "?", "choices": ["x"]}]}, "two choices"),
            ({"questions": [{"id": "a", "type": "text", "text": "?"}, {"id": "a", "type": "text", "text": "?"}]}, "different ids"),
        ):
            with self.assertRaisesRegex(ValueError, msg):
                Survey.parse(raw)


def openai_transport(seen: list, content: str) -> httpx.MockTransport:
    def handle(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})
    return httpx.MockTransport(handle)


class ExtractorTest(unittest.TestCase):
    def run_extract(self, q, content):
        seen: list = []
        ex = Extractor("http://llm/v1", "m", "k", openai_transport(seen, content))
        try:
            return asyncio.run(ex.extract(q, "whatever")), seen
        finally:
            asyncio.run(ex.close())

    def test_value_goes_through_the_rules(self):
        value, seen = self.run_extract(Q["seats"], 'Sure: {"value": 12}')
        self.assertEqual(value, 12)
        self.assertEqual(str(seen[0].url), "http://llm/v1/chat/completions")
        self.assertEqual(seen[0].headers["authorization"], "Bearer k")
        self.assertIs(self.run_extract(Q["recommend"], '{"value": false}')[0], False)

    def test_unclear_and_out_of_range(self):
        for content in ('{"value": "unclear"}', '{"value": 9}', "no json", '{"other": 1}'):
            with self.assertRaises(Unclear, msg=content):
                self.run_extract(Q["rating"], content)


class StoreTest(unittest.TestCase):
    def test_rows_and_csv(self):
        with tempfile.TemporaryDirectory() as d:
            store = Store(os.path.join(d, "a.sqlite3"))
            store.start("r1", SURVEY.id, "survey-r1")
            store.answer("r1", "rating", 4, "four", "rules")
            store.answer("r1", "recommend", True, "yes", "rules")
            store.answer("r1", "improve", "=HYPERLINK(1)", "=HYPERLINK(1)", "rules")
            store.finish("r1", "partial")
            store.finish("r1", "complete")  # the first end stays
            store.start("r2", SURVEY.id, "survey-r2")
            store.answer("r2", "seats", None, "", "skipped")
            rows = store.rows(SURVEY)
            store.close()
        self.assertEqual(rows[0], {"response": "r1", "status": "partial", "rating": 4, "channel": None, "recommend": True, "seats": None, "improve": "=HYPERLINK(1)"})
        self.assertEqual(rows[1]["status"], "started")
        lines = results.to_csv(SURVEY, rows).splitlines()
        self.assertEqual(lines[0], "response,status,rating,channel,recommend,seats,improve")
        self.assertEqual(lines[1], "r1,partial,4,,yes,,'=HYPERLINK(1)")
        self.assertEqual(results.cell(-3), "-3")


class FakeRoom:
    def __init__(self):
        self.sent: list = []

    async def send_message(self, payload, topic, to=None):
        self.sent.append((topic, json.loads(payload)))


class InterviewTest(unittest.TestCase):
    """Typed replies against a room that records what the agent sends."""

    def interview(self, replies, store, **kw):
        cfg = agent.Config(api_secret=SECRET, reply_timeout=0.3, confirm_seconds=0.1, **kw)
        room = FakeRoom()
        iv = agent.Interview(room, SURVEY, store, "r1", cfg)
        iv.drain_replies = lambda: None  # it would drop the replies queued before the question
        for r in replies:
            iv.inbox.put_nowait(r)
        return iv, room

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.store = Store(os.path.join(self.dir.name, "a.sqlite3"))
        self.store.start("r1", SURVEY.id, "room")

    def tearDown(self):
        self.store.close()
        self.dir.cleanup()

    def answers(self, room):
        return [b for t, b in room.sent if t == agent.ANSWER_TOPIC]

    def test_a_clear_reply_is_saved(self):
        iv, room = self.interview([(agent.REPLY_TOPIC, "four"), (agent.OK_TOPIC, "{}")], self.store)
        self.assertEqual(asyncio.run(iv.ask(1, Q["rating"])), 4)
        self.assertEqual(room.sent[0], (agent.QUESTION_TOPIC, {"index": 1, "total": 5, "id": "rating", "type": "rating", "choices": []}))
        self.assertEqual(self.answers(room), [{"id": "rating", "value": 4, "shown": "4 of 5", "skipped": False}])
        self.assertEqual(self.store.rows(SURVEY)[0]["rating"], 4)

    def test_unclear_asks_once_more_with_a_hint_then_skips(self):
        iv, room = self.interview([(agent.REPLY_TOPIC, "dunno"), (agent.REPLY_TOPIC, "still dunno")], self.store)
        captions: list = []

        async def say(text):
            captions.append(text)
        iv.say = say
        self.assertIsNone(asyncio.run(iv.ask(3, Q["recommend"])))
        self.assertEqual(captions[0], Q["recommend"].text)
        self.assertTrue(captions[1].startswith("Sorry, I did not get that. Please answer yes or no."))
        self.assertEqual(self.answers(room), [{"id": "recommend", "value": None, "shown": "skipped", "skipped": True}])

    def test_change_asks_again(self):
        iv, room = self.interview([(agent.REPLY_TOPIC, "phone"), (agent.REDO_TOPIC, "{}"), (agent.REPLY_TOPIC, "the documentation")], self.store)
        iv.say = lambda text: asyncio.sleep(0)
        self.assertEqual(asyncio.run(iv.ask(2, Q["channel"])), "documentation")
        self.assertEqual([a["value"] for a in self.answers(room)], ["phone", "documentation"])
        self.assertEqual(self.store.rows(SURVEY)[0]["channel"], "documentation")

    def test_a_model_reads_what_the_rules_cannot(self):
        iv, room = self.interview([(agent.REPLY_TOPIC, "a baker's dozen")], self.store)
        iv.say = lambda text: asyncio.sleep(0)
        iv.extractor = Extractor("http://llm/v1", "m", None, openai_transport([], '{"value": 13}'))
        self.assertEqual(asyncio.run(iv.ask(4, Q["seats"])), 13)
        with self.store._lock:
            how = self.store._db.execute("SELECT how, reply FROM answers").fetchone()
        self.assertEqual(how, ("model", "a baker's dozen"))

    def test_it_waits_for_the_page(self):
        iv, _ = self.interview([(agent.REPLY_TOPIC, "early"), (agent.READY_TOPIC, "{}")], self.store)
        self.assertTrue(asyncio.run(iv.wait_ready(0.2)))
        self.assertFalse(asyncio.run(iv.wait_ready(0.1)))

    def test_spoken_replies_are_transcribed(self):
        iv, room = self.interview([], self.store)
        iv.say = lambda text: asyncio.sleep(0)

        class Talk:
            async def transcribe(self, pcm, rate):
                return " Yes, definitely. "
        iv.talk = Talk()
        iv.spoken.put_nowait(b"\x00\x00" * 100)
        self.assertIs(asyncio.run(iv.ask(3, Q["recommend"])), True)


class SpeechTest(unittest.TestCase):
    def test_transcribe_and_speak(self):
        seen: list = []

        def handle(req: httpx.Request) -> httpx.Response:
            seen.append(req)
            if req.url.path.endswith("/audio/transcriptions"):
                return httpx.Response(200, json={"text": "four"})
            return httpx.Response(200, content=speech.to_wav(tone(0.5, rate=16000), 16000))

        cfg = speech.SpeechConfig.from_env({"OPENAI_BASE_URL": "http://tts/v1/", "OPENAI_STT_MODEL": "s", "OPENAI_TTS_MODEL": "t", "OPENAI_TTS_VOICE": "v", "SURVEY_LANGUAGE": "en"})
        talk = speech.Speech(cfg, httpx.MockTransport(handle))

        async def go():
            try:
                return await talk.transcribe(tone(0.5), 24000), await talk.speak("Hello", 24000)
            finally:
                await talk.close()
        text, pcm = asyncio.run(go())
        self.assertEqual(text, "four")
        self.assertIn(b"RIFF", seen[0].content)
        self.assertIn(b'name="language"', seen[0].content)
        self.assertEqual(json.loads(seen[1].content), {"model": "t", "voice": "v", "input": "Hello", "response_format": "wav"})
        self.assertAlmostEqual(len(pcm) / 2 / 24000, 0.5, delta=0.05)  # resampled from 16 kHz

    def test_config(self):
        with self.assertRaisesRegex(ValueError, "OPENAI_STT_MODEL"):
            speech.SpeechConfig.from_env({"OPENAI_BASE_URL": "http://x"})
        cfg = speech.SpeechConfig.from_env({"OPENAI_BASE_URL": "http://x", "OPENAI_STT_MODEL": "s", "OPENAI_TTS_MODEL": "t", "OPENAI_TTS_VOICE": "v", "OPENAI_API_KEY": "sk-hidden"})
        self.assertNotIn("sk-hidden", repr(cfg))

    def test_utterances(self):
        cut = speech.Utterances(24000, 500)
        chunk = 480  # samples in 20 ms
        out = [cut.feed(tone(0.02)) for _ in range(30)] + [cut.feed(b"\x00\x00" * chunk) for _ in range(45)]
        self.assertEqual(out[2], "start")
        sound = [o for o in out if isinstance(o, bytes) and o]
        self.assertEqual(len(sound), 1)
        self.assertGreater(len(sound[0]) / 2 / 24000, 0.6)
        blip = [cut.feed(tone(0.02)) for _ in range(3)] + [cut.feed(b"\x00\x00" * chunk) for _ in range(45)]
        self.assertIn(b"", blip)  # too short to be an answer


class ConfigTest(unittest.TestCase):
    def test_from_env(self):
        c = agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET})
        self.assertIsNone(c.speech)
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "complete"):
            agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET[:-1]})
        with self.assertRaisesRegex(ValueError, "SURVEY_MODE"):
            agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET, "SURVEY_MODE": "x"})
        with self.assertRaisesRegex(ValueError, "OPENAI_BASE_URL"):
            agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET, "SURVEY_MODE": "voice"})

    def test_tokens(self):
        claims = decode_token(agent.mint_token(AccessToken(SECRET), "survey-1", voice=False)).claims
        self.assertEqual(claims["sub"], "survey-agent")
        self.assertEqual(claims["grants"], {"publish": False, "subscribe": True, "sources": [], "message": True})
        claims = decode_token(server.mint_respondent_token(AccessToken(SECRET), "survey-1", "respondent-1")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})
        self.assertEqual(claims["exp"] - claims["iat"], 600)


class SeatsTest(unittest.TestCase):
    def test_seats(self):
        now = [1000.0]
        seats = server.Seats(b"k" * 32, clock=lambda: now[0])
        seat = seats.issue("abc", "survey-abc", "respondent-1")
        self.assertEqual(seats.read(seat), ("abc", "survey-abc", "respondent-1"))
        self.assertIsNone(seats.read(seat.replace("respondent-1", "respondent-2")))
        self.assertIsNone(server.Seats(b"x" * 32).read(seat))
        self.assertIsNone(seats.read(None))
        now[0] += server.SEAT_LIFE + 1
        self.assertIsNone(seats.read(seat))


class HttpTest(unittest.TestCase):
    """The HTTP answers, with a real server on a free port and an agent starter that records."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.store = Store(os.path.join(self.dir.name, "a.sqlite3"))
        self.started: list = []
        fake = SimpleNamespace(config=SimpleNamespace(speech=None), start=lambda *a: self.started.append(a) or len(self.started) < 2)
        handler = server.make_handler(AccessToken(SECRET), server.Seats(), fake, self.store, SURVEY, server.RateLimit(1000), "survey", "pass", False)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.store.close()
        self.dir.cleanup()

    def call(self, path, body=None, headers=None):
        req = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(), method="GET" if body is None else "POST", headers=headers or {})
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_health_and_page(self):
        self.assertEqual(self.call("/healthz"), (200, b"ok"))
        status, page = self.call("/")
        self.assertEqual(status, 200)
        self.assertIn(b"Start the survey", page)
        self.assertEqual(self.call("/nope")[0], 404)

    def test_start_and_token(self):
        status, body = self.call("/api/start", {})
        self.assertEqual(status, 200)
        r = json.loads(body)
        self.assertRegex(r["room"], "^survey-[0-9a-f]{16}$")
        self.assertEqual((r["agent"], r["questions"], r["voice"]), ("survey-agent", 5, False))
        self.assertEqual(self.started[0][1:], (r["room"], r["identity"]))
        claims = decode_token(r["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), (r["room"], r["identity"]))
        status, body = self.call("/api/token", {"seat": r["seat"]})
        self.assertEqual(decode_token(json.loads(body)["token"]).claims["sub"], r["identity"])
        self.assertEqual(self.call("/api/token", {"seat": r["seat"] + "x"})[0], 403)
        self.assertEqual(self.call("/api/start", {})[0], 503)  # the starter is full

    def test_results_need_the_passcode(self):
        self.store.start("r1", SURVEY.id, "survey-r1")
        self.store.answer("r1", "rating", 5, "five", "rules")
        self.assertEqual(self.call("/results.csv")[0], 401)
        bad = {"authorization": "Basic " + base64.b64encode(b"x:nope").decode()}
        self.assertEqual(self.call("/results.csv", headers=bad)[0], 401)
        good = {"authorization": "Basic " + base64.b64encode(b"x:pass").decode()}
        status, body = self.call("/results.csv", headers=good)
        self.assertEqual(status, 200)
        self.assertIn(b"r1,started,5,", body)


if __name__ == "__main__":
    unittest.main()
