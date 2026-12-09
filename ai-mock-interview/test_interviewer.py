"""Tests without network or keys: python -m unittest (or pytest).

The speech and language model server is replaced by httpx.MockTransport, the
room by a small fake, and closing the room by a function that records it."""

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

import interviewer
import server
from llm import OpenAICompatible, to_wav
from voice import Utterances

SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_STT_MODEL": "whisper",
    "OPENAI_CHAT_MODEL": "chat",
    "OPENAI_TTS_MODEL": "tts",
    "OPENAI_TTS_VOICE": "alloy",
}
CANDIDATE = "candidate-abc123"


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
    name = "interview-1"

    def __init__(self):
        self.sent = []
        self.on_send = None

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload), list(to) if to else None))
        if self.on_send:
            self.on_send(topic, json.loads(payload))

    def on(self, topic):
        return [(body, to) for t, body, to in self.sent if t == topic]


class FakeVoice:
    def __init__(self):
        self.pushed = []

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass


def fake_server(log, plan=None, follow_ups=("Can you give an example?",)):
    follow_ups = list(follow_ups)

    def handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/audio/transcriptions"):
            return httpx.Response(200, json={"text": "I led the migration."})
        if path.endswith("/chat/completions"):
            body = json.loads(request.content)
            log.append(body)
            system = body["messages"][0]["content"]
            if '"questions"' in system:
                answer = plan if plan is not None else json.dumps({"questions": [
                    {"text": "Why this role?", "points": ["motivation"]},
                    {"text": "Tell me about a conflict.", "points": ["situation", "result"]}]})
            elif '"follow_up"' in system:
                answer = json.dumps({"follow_up": follow_ups.pop(0) if follow_ups else ""})
            else:
                answer = "Clear answers; practise giving numbers."
            return httpx.Response(200, json={"choices": [{"message": {"content": answer}}]})
        if path.endswith("/audio/speech"):
            return httpx.Response(200, content=to_wav(tone(0.2), 24000), headers={"content-type": "audio/wav"})
        return httpx.Response(404)
    return httpx.MockTransport(handle)


def message(identity, topic, body):
    return rtc.Message(payload=json.dumps(body), topic=topic, sender=rtc.MessageSender(sid="PA_x", identity=identity),
                       sent_at=datetime.datetime.now(datetime.timezone.utc))


class UtterancesTest(unittest.TestCase):
    def test_a_pause_to_think_does_not_end_the_answer(self):
        u = Utterances(24000, 500)
        events = [e for e in (u.feed(c) for c in chunks(tone(1) + silence(1.5) + tone(1) + silence(2.5))) if e is not None]
        self.assertEqual(len(events), 2)  # "start" and one utterance with both parts

    def test_finish_ends_it_now(self):
        u = Utterances(24000, 500)
        for c in chunks(tone(1)):
            u.feed(c)
        self.assertTrue(u.talking)
        self.assertGreater(len(u.finish()), 24000)
        self.assertFalse(u.talking)
        self.assertEqual(u.finish(), b"")


class PlanTest(unittest.TestCase):
    def test_checked(self):
        plan = interviewer.check_plan({"questions": [{"text": " Why? ", "points": ["a", 3, ""]}, {"text": ""}, "x"]}, "technical")
        self.assertEqual([(q.text, q.points) for q in plan], [("Why?", ["a"])])

    def test_default_when_empty(self):
        plan = interviewer.check_plan({"questions": "none"}, "technical")
        self.assertEqual([q.text for q in plan], interviewer.DEFAULT_PLAN["technical"])

    def test_clip_counts_bytes(self):
        text = interviewer.clip("日本" * 1000, 100)
        self.assertLessEqual(len(text.encode()), 103)


class InterviewTest(unittest.IsolatedAsyncioTestCase):
    def make(self, **kw):
        self.log, self.closed = [], []
        self.room, self.voice = FakeRoom(), FakeVoice()
        config = interviewer.Config.from_env(ENV)
        llm = OpenAICompatible(config.llm, transport=fake_server(self.log, **kw))

        async def close_room(name):
            self.closed.append(name)
        setup = interviewer.Setup(candidate=CANDIDATE, role="Backend engineer", description="Go and SQL", minutes=10)
        return interviewer.Interviewer(self.room, self.voice, config, setup, llm=llm, close_room=close_room)

    async def test_the_whole_interview(self):
        iv = self.make()
        # When the interviewer has asked a question and listens, the candidate
        # answers and presses I'm done.
        asked = []

        async def answer():
            await iv._heard(tone(0.5))  # transcribed by the made-up server
            iv.heard.put_nowait(None)

        def on_send(topic, body):
            if topic == "interview.question":
                asked.append(body["text"])
            elif topic == "agent.state" and body["state"] == "listening" and asked:
                asked.pop()
                asyncio.get_running_loop().call_later(0.05, lambda: asyncio.ensure_future(answer()))
        self.room.on_send = on_send
        await asyncio.wait_for(iv.interview(), 30)

        cards = [(b["n"], b["total"], b["text"], b["followUp"]) for b, to in self.room.on("interview.question")]
        self.assertEqual(cards, [(1, 2, "Why this role?", False), (1, 2, "Can you give an example?", True),
                                 (2, 2, "Tell me about a conflict.", False)])
        self.assertTrue(all(to == [CANDIDATE] for _, to in self.room.on("interview.question")))
        (review, to), = self.room.on("interview.review")
        self.assertEqual((review["text"], to), ("Clear answers; practise giving numbers.", [CANDIDATE]))
        self.assertEqual(self.closed, ["interview-1"])
        # The plan saw the role and the job description; the review saw the answers.
        self.assertIn("Backend engineer", self.log[0]["messages"][1]["content"])
        self.assertIn("Candidate: I led the migration.", self.log[-1]["messages"][1]["content"])
        self.assertEqual(len([1 for b, _ in self.room.on("transcript") if b.get("speaker") == CANDIDATE]), 3)
        await iv.close()

    async def test_moves_on_without_an_answer(self):
        iv = self.make()
        old = interviewer.FIRST_WORD
        interviewer.FIRST_WORD = 0.1
        try:
            self.assertEqual(await iv.answer(), "")
        finally:
            interviewer.FIRST_WORD = old
        await iv.close()

    async def test_done_only_from_the_candidate(self):
        iv = self.make()
        iv.on_message(message("someone-else", "interview.done", {}))
        self.assertFalse(iv._done)
        iv.on_message(message(CANDIDATE, "interview.done", {}))
        self.assertTrue(iv._done)
        await iv.close()

    async def test_no_follow_up_when_covered_or_broken(self):
        iv = self.make(follow_ups=("",))
        self.assertEqual(await iv.follow_up(interviewer.Question("Q?", ["a"]), "answer"), "")
        await iv.close()


class TokenTest(unittest.TestCase):
    def setUp(self):
        self.config = interviewer.Config.from_env(ENV)

    def test_grants(self):
        claims = decode_token(interviewer.mint_token(interviewer.AccessToken(SECRET), "interview-1")).claims
        self.assertEqual((claims["sub"], claims["maxResolution"]), ("interviewer", "720p"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})
        claims = decode_token(server.mint_candidate_token(interviewer.AccessToken(SECRET), "interview-1", CANDIDATE)).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": True})

    def test_setup_is_checked(self):
        good = {"role": "Designer", "kind": "behavioural", "minutes": 15}
        self.assertEqual(server.check_setup(good), ("Designer", "", "behavioural", 15))
        for bad in ({**good, "role": "x"}, {**good, "kind": "case"}, {**good, "minutes": 60}, {**good, "description": "x" * 3001}):
            with self.assertRaises(server.Refused):
                server.check_setup(bad)

    def test_an_interview_and_a_new_token_for_it(self):
        stub = StubInterviews()
        res = server.token_response({"passcode": PASSCODE, "role": "Designer", "kind": "technical", "minutes": 10},
                                    PASSCODE, self.config, None, stub)
        self.assertEqual((res["room"], res["identity"], res["interviewer"], res["minutes"]), ("interview-1", CANDIDATE, "interviewer", 10))
        again = server.token_response({"passcode": PASSCODE, "room": "interview-1", "identity": CANDIDATE}, PASSCODE, self.config, None, stub)
        self.assertEqual(decode_token(again["token"]).claims["sub"], CANDIDATE)
        with self.assertRaisesRegex(server.Refused, "ended"):
            server.token_response({"passcode": PASSCODE, "room": "interview-1", "identity": "candidate-x"}, PASSCODE, self.config, None, stub)
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            server.token_response({"passcode": "nope"}, PASSCODE, self.config, None, stub)


class StubInterviews:
    def start(self, role, description, kind, minutes):
        return "interview-1", CANDIDATE

    def candidate(self, room):
        return CANDIDATE if room == "interview-1" else None


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(PASSCODE, None, "Set PURPLEUME_API_SECRET", None))
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def test_answers(self):
        with urllib.request.urlopen(self.base + "/healthz", timeout=5) as res:
            self.assertEqual(res.status, 200)
        with urllib.request.urlopen(self.base + "/", timeout=5) as res:
            self.assertIn(b"@purpleume/rtc", res.read())
        req = urllib.request.Request(self.base + "/api/token", data=b'{"passcode": "nope"}', headers={"content-type": "application/json"})
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(e.exception.code, 401)


if __name__ == "__main__":
    unittest.main()
