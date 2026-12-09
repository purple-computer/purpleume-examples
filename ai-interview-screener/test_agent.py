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
import tempfile
from pathlib import Path

from screener import Plan, Screener, read_summary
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
        self.assertEqual((c.screener.base_url, c.screener.model), ("https://api.example.com/v1", "chat-test"))
        self.assertEqual(len(c.plan.questions), 4)  # questions.json
        self.assertEqual(c.summaries.name, "summaries")
        self.assertEqual(agent.Config.from_env({**ENV, "SUMMARY_DIR": "/data/s"}).summaries, Path("/data/s"))

    def test_missing(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env(ENV)
        self.assertNotIn("model-key", repr(c.screener) + repr(c.speech))

    def test_plan(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "q.json"
            for bad in ("{", "[]", '{"job": "x", "questions": []}', '{"job": "", "questions": ["a"]}', '{"job": "x", "questions": [1]}'):
                path.write_text(bad, encoding="utf-8")
                with self.assertRaises(ValueError):
                    Plan.load(path)
            path.write_text('{"job": " Barista ", "questions": [" Why us? "]}', encoding="utf-8")
            self.assertEqual(Plan.load(path), Plan("Barista", ("Why us?",)))


class SummaryTest(unittest.TestCase):
    ANSWERS = [("Why us?", "I like coffee."), ("When can you start?", "")]

    def test_json(self):
        content = json.dumps({"summary": "Likes coffee.", "answers": [{"question": "Why us?", "notes": "Motivated by coffee."}],
                              "follow_up": ["Ask about weekends.", 3], "score": 9})
        got = read_summary(content, self.ANSWERS)
        self.assertEqual(got["summary"], "Likes coffee.")
        self.assertEqual(got["answers"], [{"question": "Why us?", "answer": "I like coffee.", "notes": "Motivated by coffee."},
                                          {"question": "When can you start?", "answer": "", "notes": ""}])
        self.assertEqual(got["follow_up"], ["Ask about weekends."])
        self.assertNotIn("score", got)  # what the model adds beyond the form is dropped

    def test_fence_and_plain_text(self):
        self.assertEqual(read_summary('```json\n{"summary": "S"}\n```', self.ANSWERS)["summary"], "S")
        self.assertEqual(read_summary("Just text.", self.ANSWERS)["summary"], "Just text.")
        self.assertEqual(read_summary("[1]", self.ANSWERS)["summary"], "")

    def test_save(self):
        with tempfile.TemporaryDirectory() as d:
            path = agent.save_summary(Path(d) / "s", "screen-1", {"candidate": "Mei"})
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"candidate": "Mei"})
            self.assertEqual([p.name for p in path.parent.iterdir()], ["screen-1.json"])
            self.assertEqual(server.read_summaries(Path(d) / "s"), [{"candidate": "Mei"}])
            self.assertEqual(server.read_summaries(Path(d) / "missing"), [])


class Person:
    def __init__(self, identity, name):
        self.identity, self.name = identity, name


class Message:
    def __init__(self, topic, sender):
        self.topic, self.sender, self.payload = topic, sender, "{}"


class FakeRoom:
    name = "screen-1"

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


class InterviewTest(unittest.TestCase):
    def setUp(self):
        self.requests = []
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def server(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": "I have used Zendesk for two years."})
        if request.url.path == "/v1/audio/speech":
            return httpx.Response(200, content=to_wav(tone(0.2, 22050), 22050))
        if request.url.path == "/v1/chat/completions":
            content = json.dumps({"summary": "Two years of Zendesk.", "answers": [], "follow_up": ["Ask about shifts."]})
            return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": content}}]})
        return httpx.Response(404)

    def make(self, room, voice):
        config = agent.Config.from_env({**ENV, "SUMMARY_DIR": self.dir.name})
        transport = httpx.MockTransport(self.server)
        return agent.Agent(room, voice, config,  # type: ignore[arg-type]
                           speech=Speech(config.speech, transport=transport), screener=Screener(config.screener, transport=transport))

    def test_whole_interview(self):
        room, voice = FakeRoom(), FakeVoice()
        given = iter(["I calmed them down.", "Zendesk, two years.", "Yes.", ""])

        async def go():
            a = self.make(room, voice)

            async def scripted():  # the answers, as _answer would collect them
                return next(given)

            a._answer = scripted  # type: ignore[method-assign]
            a.candidate = Person("candidate-abcdef", "Mei")  # type: ignore[assignment]
            a._present.set()
            try:
                await asyncio.wait_for(a.interview(), 10)
            finally:
                await a.close()
            return a

        a = asyncio.run(go())
        progress = [b for t, b, _ in room.sent if t == "interview.progress"]
        self.assertEqual(progress, [{"question": n, "of": 4} for n in (1, 2, 3, 4)])
        said = [b["text"] for t, b, _ in room.sent if t == "transcript" and b["final"]]
        self.assertTrue(said[0].startswith("Hello Mei, thank you for joining."))
        self.assertEqual(said[1:5], list(a.config.plan.questions))
        self.assertEqual(said[-1], agent.CLOSING)
        chat = json.loads([r for r in self.requests if r.url.path.endswith("/completions")][0].content)
        self.assertIn("Do not score, rank or recommend", chat["messages"][0]["content"])
        self.assertIn("A: Zendesk, two years.", chat["messages"][1]["content"])
        self.assertIn("A: (no answer)", chat["messages"][1]["content"])
        saved = json.loads((Path(self.dir.name) / "screen-1.json").read_text(encoding="utf-8"))
        self.assertEqual((saved["candidate"], saved["summary"], saved["follow_up"]), ("Mei", "Two years of Zendesk.", ["Ask about shifts."]))
        self.assertEqual([x["answer"] for x in saved["answers"]], ["I calmed them down.", "Zendesk, two years.", "Yes.", ""])
        self.assertIn(("interview.done", {"saved": True}, None), room.sent)

    def test_an_answer_ends_on_a_pause_or_on_the_button(self):
        room, voice = FakeRoom(), FakeVoice()
        mei = Person("candidate-abcdef", "Mei")

        async def go():
            a = self.make(room, voice)
            a.candidate = mei  # type: ignore[assignment]
            old = agent.ANSWER_PAUSE
            agent.ANSWER_PAUSE = 0.3
            try:
                await a._hear(tone(1))  # transcribed into the open answer
                first = await asyncio.wait_for(a._answer(), 5)
                a.on_message(Message("interview.next", Person("candidate-other", "X")))  # not the candidate
                self.assertFalse(a._finished.is_set())
                a.on_message(Message("interview.next", mei))
                second = await asyncio.wait_for(a._answer(), 5)  # the button, without a word
            finally:
                agent.ANSWER_PAUSE = old
                await a.close()
            return first, second

        first, second = asyncio.run(go())
        self.assertEqual((first, second), ("I have used Zendesk for two years.", ""))
        heard = [(b["speaker"], b["text"]) for t, b, _ in room.sent if t == "transcript"]
        self.assertEqual(heard, [("candidate-abcdef", "I have used Zendesk for two years.")])


class TokenTest(unittest.TestCase):
    def test_interviewer_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "screen-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"], claims["maxResolution"]), ("screen-1", "interviewer", "AI interviewer", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_candidate_token(self):
        claims = decode_token(server.mint_candidate_token(agent.AccessToken(SECRET), "screen-1", "candidate-abcdef", "Mei")).claims
        self.assertEqual((claims["sub"], claims["name"]), ("candidate-abcdef", "Mei"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_checks(self):
        self.assertEqual(server.check_name(" Mei Lin "), "Mei Lin")
        for bad in ("", "<b>", "x" * 41, None):
            with self.assertRaises(server.Refused):
                server.check_name(bad)
        with self.assertRaises(server.Refused) as e:
            server.check_passcode("x", "short", "RECRUITER_PASSCODE")
        self.assertEqual((e.exception.status, str(e.exception)), (503, "Set RECRUITER_PASSCODE to 12 or more characters"))


class FakeConversations:
    def __init__(self):
        self.started = 0

    def start(self):
        self.started += 1
        return "screen-%d" % self.started

    def active(self, room):
        return room == "screen-1"


RECRUITER = "recruiter passcode 1"


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.config = agent.Config.from_env({**ENV, "SUMMARY_DIR": self.dir.name})
        agent.save_summary(Path(self.dir.name), "screen-0", {"candidate": "Mei", "finished_at": 1})
        agent.save_summary(Path(self.dir.name), "screen-9", {"candidate": "Ken", "finished_at": 2})
        self.conversations = FakeConversations()
        handler = server.make_handler(PASSCODE, self.config, None, self.conversations, RECRUITER)  # type: ignore[arg-type]
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.dir.cleanup()

    def call(self, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req) as res:
                raw = res.read()
                return res.status, json.loads(raw) if res.headers["content-type"] == "application/json" else raw
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read()

    def test_pages(self):
        self.assertEqual(self.call("/healthz")[0], 200)
        self.assertIn(b"@purpleume/rtc", self.call("/")[1])
        self.assertIn(b"recruiter.js", self.call("/recruiter")[1])

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong", "name": "Mei"})[0], 401)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 400)
        status, body = self.call("/api/token", {"passcode": PASSCODE, "name": "Mei"})
        self.assertEqual(status, 200)
        self.assertEqual((body["room"], body["agent"], body["questions"]), ("screen-1", "interviewer", 4))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"]), ("screen-1", body["identity"], "Mei"))
        status, again = self.call("/api/token", {"passcode": PASSCODE, "name": "Mei", "room": "screen-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(self.conversations.started, 1)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "name": "Mei", "room": "screen-1", "identity": "interviewer"})[0], 404)

    def test_summaries_need_the_recruiter_passcode(self):
        self.assertEqual(self.call("/api/summaries", {"passcode": PASSCODE})[0], 401)  # the candidates' passcode is not enough
        status, body = self.call("/api/summaries", {"passcode": RECRUITER})
        self.assertEqual(status, 200)
        self.assertEqual(body["job"], self.config.plan.job)
        self.assertEqual([r["candidate"] for r in body["interviews"]], ["Ken", "Mei"])  # the latest first


if __name__ == "__main__":
    unittest.main()
