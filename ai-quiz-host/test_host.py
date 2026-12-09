"""Tests without network or keys: python -m unittest (or pytest).

The language model and speech server is replaced by httpx.MockTransport, and
the room by a small fake."""

from __future__ import annotations

import array
import asyncio
import datetime
import io
import json
import math
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import wave
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
from purpleume import decode_token, rtc

import host
import server
from llm import OpenAICompatible

SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODES = {"HOST_PASSCODE": "producer passcode 1", "CONTESTANT_PASSCODE": "contestant passcode", "AUDIENCE_PASSCODE": "audience passcode 1"}
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_CHAT_MODEL": "chat",
    "OPENAI_TTS_MODEL": "tts",
    "OPENAI_TTS_VOICE": "alloy",
}
HERE = Path(__file__).resolve().parent
Q1 = host.Question("q1", "Largest planet?", ["Saturn", "Jupiter", "Neptune", "Earth"], 1)
Q2 = host.Question("q2", "Sides of a hexagon?", ["5", "6", "7", "8"], 1)


def wav(seconds: float = 0.1, rate: int = 24000) -> bytes:
    pcm = array.array("h", (int(4000 * math.sin(i / 10)) for i in range(int(seconds * rate)))).tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


class FakeParticipant:
    def __init__(self, name):
        self.name = name


class FakeRoom:
    state = "connected"

    def __init__(self):
        self.sent = []
        self.on_send = None
        self.names = {"contestant-aaaaaa": "Alice", "contestant-bbbbbb": "Bob"}

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))
        if self.on_send:
            self.on_send(topic, json.loads(payload))

    def participant(self, identity):
        return FakeParticipant(self.names[identity]) if identity in self.names else None

    def on(self, topic):
        return [body for t, body in self.sent if t == topic]


class FakeVoice:
    def __init__(self):
        self.pushed = 0

    async def push(self, pcm):
        self.pushed += 1

    async def drain(self):
        pass


def fake_server(log, fail_chat=False):
    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/chat/completions"):
            log.append(json.loads(request.content))
            if fail_chat:
                return httpx.Response(500)
            return httpx.Response(200, json={"choices": [{"message": {"content": "What a round!"}}]})
        if request.url.path.endswith("/audio/speech"):
            return httpx.Response(200, content=wav(), headers={"content-type": "audio/wav"})
        return httpx.Response(404)
    return httpx.MockTransport(handle)


def message(identity, topic, body):
    return rtc.Message(payload=json.dumps(body), topic=topic, sender=rtc.MessageSender(sid="PA_x", identity=identity),
                       sent_at=datetime.datetime.now(datetime.timezone.utc))


class QuestionsTest(unittest.TestCase):
    def test_the_example_file(self):
        questions = host.load_questions(HERE / "questions.json")
        self.assertEqual(len(questions), 5)
        self.assertNotIn("answer", questions[0].card(1, 5, 15))

    def test_bad_files(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "q.json"
            p.write_text(json.dumps([{"id": "x", "text": "?", "choices": ["a", "b"], "answer": 0}]))
            with self.assertRaisesRegex(ValueError, "four choices"):
                host.load_questions(p)
            p.write_text(json.dumps([{"id": "x"}]))
            with self.assertRaisesRegex(ValueError, "needs id"):
                host.load_questions(p)
            p.write_text("[]")
            with self.assertRaisesRegex(ValueError, "no questions"):
                host.load_questions(p)

    def test_config(self):
        c = host.Config.from_env({**ENV, "QUIZ_SECONDS": "20"}, HERE)
        self.assertEqual((c.seconds, len(c.questions)), (20, 5))
        with self.assertRaisesRegex(ValueError, "QUIZ_SECONDS"):
            host.Config.from_env({**ENV, "QUIZ_SECONDS": "2"}, HERE)
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            host.Config.from_env({k: v for k, v in ENV.items() if k != "OPENAI_TTS_VOICE"}, HERE)


class ScoresTest(unittest.TestCase):
    def test_points_and_table(self):
        s = host.Scores(names={"contestant-aaaaaa": "Alice", "contestant-bbbbbb": "Bob"})
        self.assertEqual(s.score(Q1, {"contestant-aaaaaa": 1, "contestant-bbbbbb": 0}), ["contestant-aaaaaa"])
        self.assertEqual([(r["name"], r["score"]) for r in s.table()], [("Alice", 1), ("Bob", 0)])


class ShowTest(unittest.IsolatedAsyncioTestCase):
    def make(self, seconds=1, questions=(Q1,), **kw):
        self.log = []
        self.room, self.voice = FakeRoom(), FakeVoice()
        config = host.Config(api_secret=SECRET, llm=host.LLMConfig.from_env(ENV), questions=list(questions), seconds=seconds)
        self.show = host.Show(self.room, self.voice, config, llm=OpenAICompatible(config.llm, transport=fake_server(self.log, **kw)))
        return self.show

    async def test_a_question_with_answers(self):
        show = self.make()

        def on_send(topic, body):
            if topic == "quiz.open":
                show.on_message(message("contestant-aaaaaa", "quiz.answer", {"id": "q1", "choice": 1}))
                show.on_message(message("contestant-aaaaaa", "quiz.answer", {"id": "q1", "choice": 0}))  # twice
                show.on_message(message("contestant-bbbbbb", "quiz.answer", {"id": "q0", "choice": 1}))  # another question
                show.on_message(message("viewer-cccccc", "quiz.answer", {"id": "q1", "choice": 1}))  # not a contestant
                show.on_message(message("contestant-bbbbbb", "quiz.answer", {"id": "q1", "choice": 3}))
        self.room.on_send = on_send
        await show.ask(Q1, 1, 1)
        self.assertEqual([t for t, _ in self.room.sent if t.startswith("quiz.")], ["quiz.question", "quiz.open", "quiz.close", "quiz.scores"])
        self.assertNotIn("answer", self.room.on("quiz.question")[0])
        self.assertEqual(self.room.on("quiz.close")[0], {"id": "q1", "answer": 1})
        self.assertEqual(self.room.on("quiz.scores")[0]["scores"], [
            {"identity": "contestant-aaaaaa", "name": "Alice", "score": 1},
            {"identity": "contestant-bbbbbb", "name": "Bob", "score": 0}])
        # The model got the numbers, and the host said the answer from the data.
        self.assertIn("1 of 2 contestants answered right: Alice. Leader: Alice.", self.log[0]["messages"][1]["content"])
        captions = [b["text"] for b in self.room.on("transcript")]
        self.assertEqual(captions[-1], "The answer is B: Jupiter. What a round!")
        await show.close()

    async def test_late_answers_are_ignored(self):
        show = self.make()
        show.open, show.deadline = Q1, show.clock() - 0.1
        show.on_message(message("contestant-aaaaaa", "quiz.answer", {"id": "q1", "choice": 1}))
        self.assertEqual(show.answers, {})
        await show.close()

    async def test_producer_controls_only_from_the_producer(self):
        show = self.make()
        show.on_message(message("contestant-aaaaaa", "quiz.control", {"action": "pause"}))
        self.assertFalse(show.paused)
        show.on_message(message("producer", "quiz.control", {"action": "pause"}))
        self.assertTrue(show.paused)
        show.on_message(message("producer", "quiz.control", {"action": "resume"}))
        self.assertFalse(show.paused)
        show.open, show.deadline = Q1, show.clock() + 5
        show.on_message(message("producer", "quiz.control", {"action": "time"}))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        self.assertGreater(show.deadline, show.clock() + 14)
        self.assertEqual(self.room.on("quiz.open")[0]["seconds"], 15)
        await show.close()

    async def test_a_whole_show_with_a_skip_and_a_failing_model(self):
        show = self.make(questions=(Q1, Q2), fail_chat=True)
        self.room.on_send = self._answer_then_skip
        result = await asyncio.wait_for(show.run(), 20)
        self.assertEqual(result, {"scores": [{"identity": "contestant-aaaaaa", "name": "Alice", "score": 1}], "winner": "Alice"})
        captions = [b["text"] for b in self.room.on("transcript")]
        self.assertIn("The answer is B: Jupiter. On to the next one!", captions)  # the line without the model
        self.assertIn("Let's skip that one.", captions)
        self.assertEqual(self.room.on("quiz.end")[0]["winner"], "Alice")
        await show.close()

    def _answer_then_skip(self, topic, body):
        if topic == "quiz.open" and body["id"] == "q1":
            self.show.on_message(message("contestant-aaaaaa", "quiz.answer", {"id": "q1", "choice": 1}))
        if topic == "quiz.open" and body["id"] == "q2":
            self.show.on_message(message("producer", "quiz.control", {"action": "skip"}))

    async def test_a_tie_has_no_leader(self):
        show = self.make()
        show.scores.score(Q1, {"contestant-aaaaaa": 1, "contestant-bbbbbb": 1})
        self.assertIsNone(show.leader())
        await show.close()


class ServerTest(unittest.TestCase):
    def setUp(self):
        config = host.Config.from_env(ENV, HERE)
        self.app = server.App({**PASSCODES, "QUIZ_ROOM": "quiz-1"}, config, None, StubHost())

    def claims(self, token):
        return decode_token(token).claims

    def test_grants_of_each_role(self):
        c = self.app.token({"role": "contestant", "name": "Alice", "passcode": PASSCODES["CONTESTANT_PASSCODE"]})
        claims = self.claims(c["token"])
        self.assertEqual((claims["room"], claims["name"], c["host"]), ("quiz-1", "Alice", "host"))
        self.assertTrue(c["identity"].startswith("contestant-"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": True})
        a = self.app.token({"role": "audience", "passcode": PASSCODES["AUDIENCE_PASSCODE"]})
        self.assertEqual(self.claims(a["token"])["grants"], {"publish": False, "subscribe": True, "message": False})
        p = self.app.token({"role": "producer", "passcode": PASSCODES["HOST_PASSCODE"]})
        self.assertEqual((p["identity"], self.claims(p["token"])["grants"]), ("producer", {"publish": False, "subscribe": True, "message": True}))
        claims = decode_token(host.mint_token(host.AccessToken(SECRET), "quiz-1")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": False, "sources": ["microphone"], "message": True})

    def test_each_role_has_its_passcode(self):
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            self.app.token({"role": "producer", "passcode": PASSCODES["CONTESTANT_PASSCODE"]})
        with self.assertRaisesRegex(server.Refused, "role"):
            self.app.token({"role": "host", "passcode": PASSCODES["HOST_PASSCODE"]})
        with self.assertRaisesRegex(server.Refused, "name"):
            self.app.token({"role": "contestant", "passcode": PASSCODES["CONTESTANT_PASSCODE"]})
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            self.app.start({"passcode": PASSCODES["AUDIENCE_PASSCODE"]})
        self.assertEqual(self.app.start({"passcode": PASSCODES["HOST_PASSCODE"]}), {"started": True})

    def test_a_new_token_needs_the_key(self):
        first = self.app.token({"role": "contestant", "name": "Alice", "passcode": PASSCODES["CONTESTANT_PASSCODE"]})
        again = self.app.token({"role": "contestant", "name": "Alice", "passcode": PASSCODES["CONTESTANT_PASSCODE"],
                                "identity": first["identity"], "key": first["key"]})
        self.assertEqual(self.claims(again["token"])["sub"], first["identity"])
        with self.assertRaisesRegex(server.Refused, "Join again"):
            self.app.token({"role": "contestant", "name": "Mallory", "passcode": PASSCODES["CONTESTANT_PASSCODE"],
                            "identity": first["identity"], "key": "guess"})


class StubHost:
    def start(self):
        return True


class HTTPTest(unittest.TestCase):
    def test_answers(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(server.App(PASSCODES, None, "Set PURPLEUME_API_SECRET", None)))
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % httpd.server_address[1]
        try:
            with urllib.request.urlopen(base + "/healthz", timeout=5) as res:
                self.assertEqual(res.status, 200)
            with urllib.request.urlopen(base + "/", timeout=5) as res:
                self.assertIn(b"@purpleume/rtc", res.read())
            body = json.dumps({"role": "audience", "passcode": PASSCODES["AUDIENCE_PASSCODE"]}).encode()
            req = urllib.request.Request(base + "/api/token", data=body, headers={"content-type": "application/json"})
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(req, timeout=5)
            self.assertEqual((e.exception.code, json.loads(e.exception.read())), (503, {"error": "Set PURPLEUME_API_SECRET"}))
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
