"""Tests without network or keys: python -m unittest (or pytest).

The speech and language model server is replaced by httpx.MockTransport, and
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
import urllib.request
import wave
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
from purpleume import decode_token, rtc

import server
import support_agent
from llm import OpenAICompatible

SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_STT_MODEL": "whisper",
    "OPENAI_CHAT_MODEL": "chat",
    "OPENAI_TTS_MODEL": "tts",
    "OPENAI_TTS_VOICE": "alloy",
    "ROOM_PASSCODE": "customer passcode",
    "STAFF_PASSCODE": "staff passcode 12",
}
HERE = Path(__file__).resolve().parent
CUSTOMER = "customer-abc123"


def wav(seconds: float = 0.1, rate: int = 24000) -> bytes:
    pcm = array.array("h", (int(4000 * math.sin(i / 10)) for i in range(int(seconds * rate)))).tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def escalate_call(reason="not in the articles", summary="Wants a refund for March."):
    return {"role": "assistant", "content": None, "tool_calls": [{"id": "1", "type": "function", "function": {
        "name": "escalate", "arguments": json.dumps({"reason": reason, "summary": summary})}}]}


class FakeRoom:
    state = "connected"
    name = "support-1"

    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))

    def on(self, topic):
        return [body for t, body in self.sent if t == topic]


class FakeVoice:
    def __init__(self):
        self.pushed, self.cleared = 0, 0

    async def push(self, pcm):
        self.pushed += 1

    async def drain(self):
        pass

    def clear(self):
        self.cleared += 1
        return 0.0


def fake_server(log, said, answers):
    said, answers = list(said), list(answers)

    def handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/audio/transcriptions"):
            return httpx.Response(200, json={"text": said.pop(0)})
        if path.endswith("/chat/completions"):
            log.append(json.loads(request.content))
            answer = answers.pop(0)
            if answer is None:
                return httpx.Response(500)
            return httpx.Response(200, json={"choices": [{"message": answer}]})
        if path.endswith("/audio/speech"):
            return httpx.Response(200, content=wav(), headers={"content-type": "audio/wav"})
        return httpx.Response(404)
    return httpx.MockTransport(handle)


class Participant:
    def __init__(self, identity, name=""):
        self.identity, self.name = identity, name


def joined(identity, name=""):
    return rtc.ParticipantJoined(participant=Participant(identity, name))  # type: ignore[arg-type]


def message(identity, topic):
    return rtc.Message(payload="{}", topic=topic, sender=rtc.MessageSender(sid="PA_x", identity=identity),
                       sent_at=datetime.datetime.now(datetime.timezone.utc))


class AgentTest(unittest.IsolatedAsyncioTestCase):
    def make(self, said=(), answers=()):
        self.log, self.escalations = [], []
        self.room, self.voice = FakeRoom(), FakeVoice()
        config = support_agent.Config.from_env(ENV, HERE)
        llm = OpenAICompatible(config.llm, transport=fake_server(self.log, said, answers))
        return support_agent.SupportAgent(self.room, self.voice, config, CUSTOMER, self.escalations.append, llm=llm)

    async def test_answers_from_the_articles(self):
        a = self.make(["How do I reset my password?"], [{"role": "assistant", "content": "Click Forgot password."}])
        await a.turn(b"\x00" * 4800)
        self.assertIn("Resetting your password", self.log[0]["messages"][0]["content"])
        self.assertEqual(self.log[0]["tools"][0]["function"]["name"], "escalate")
        self.assertEqual([b["text"] for b in self.room.on("transcript")], ["How do I reset my password?", "Click Forgot password."])
        self.assertEqual((a.state, self.escalations), ("ai", []))
        await a.close()

    async def test_the_model_escalates(self):
        a = self.make(["Why was I charged twice?"], [escalate_call()])
        await a.turn(b"\x00" * 4800)
        (e,) = self.escalations
        self.assertEqual((e.room, e.customer, e.reason, e.summary), ("support-1", CUSTOMER, "not in the articles", "Wants a refund for March."))
        self.assertEqual(e.transcript[-1], ("Customer", "Why was I charged twice?"))
        self.assertEqual(self.room.on("support.state"), [{"state": "waiting", "reason": "not in the articles"}])
        await a.close()

    async def test_rules_in_code(self):
        a = self.make(["Can I talk to a real person please"])
        await a.turn(b"\x00" * 4800)
        self.assertEqual(self.escalations[0].reason, "the customer asked for a person")
        self.assertEqual(self.log, [])  # the model was not asked
        b = self.make(["I want to cancel my subscription"])
        await b.turn(b"\x00" * 4800)
        self.assertEqual(self.escalations[0].reason, "a topic for a person: cancel")
        await a.close()
        await b.close()

    async def test_two_failures(self):
        a = self.make(["one", "two"], [None, None])
        await a.turn(b"\x00" * 4800)
        self.assertEqual(a.state, "ai")
        await a.turn(b"\x00" * 4800)
        self.assertEqual(self.escalations[0].reason, "the AI failed to answer twice")
        await a.close()

    async def test_the_button_only_from_the_customer(self):
        a = self.make()
        a.on_message(message("someone-else", "support.human"))
        self.assertEqual(a.state, "ai")
        a.on_message(message(CUSTOMER, "support.human"))
        await a._reply
        self.assertEqual(self.escalations[0].reason, "the customer pressed Talk to a person")
        await a.close()

    async def test_a_person_joins_and_the_ai_goes_quiet(self):
        a = self.make(["Thanks for joining"], [])
        await a.hand_over("x", "y")
        a.on_event(joined("customer-evil", "Mallory"))  # not a staff identity
        self.assertEqual(a.state, "waiting")
        a.on_event(joined("staff-0a0b0c", "Dana"))
        self.assertEqual((a.state, a.staff), ("human", "Dana"))
        self.assertGreater(self.voice.cleared, 0)
        await asyncio.sleep(0)
        self.assertEqual(self.room.on("support.state")[-1], {"state": "human", "name": "Dana"})
        pushed = self.voice.pushed
        await a.turn(b"\x00" * 4800)  # the customer talks to the person: captioned, not answered
        self.assertEqual(self.voice.pushed, pushed)
        self.assertEqual(self.room.on("transcript")[-1]["text"], "Thanks for joining")
        self.assertEqual(a.ticket()["staff"], "Dana")
        await a.close()

    def test_escalation_arguments(self):
        self.assertEqual(support_agent.escalation(escalate_call("", "")), {"reason": "the AI could not help", "summary": ""})
        self.assertIsNone(support_agent.escalation({"content": "hi"}))


class DeskTest(unittest.TestCase):
    def make(self):
        return server.Desk(None, support_agent.Config.from_env(ENV, HERE), 4, "e2e-", None)

    def test_queue_and_take_once(self):
        desk = self.make()
        desk.escalate(support_agent.Escalation("e2e-1", CUSTOMER, "refund", "summary", [("Customer", "hi")]))
        (call,) = desk.waiting()
        self.assertEqual((call["customer"], call["reason"], call["taken_by"]), (CUSTOMER, "refund", None))
        staff = desk.take("e2e-1", "Dana")
        claims = decode_token(staff["token"]).claims
        self.assertEqual((claims["room"], claims["name"], claims["maxResolution"]), ("e2e-1", "Dana", "audio"))
        self.assertTrue(claims["sub"].startswith("staff-"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})
        with self.assertRaisesRegex(server.Refused, "taken"):
            desk.take("e2e-1", "Eve")
        with self.assertRaisesRegex(server.Refused, "No such call"):
            desk.take("e2e-2", "Eve")  # a room that never escalated gets no staff token
        with self.assertRaisesRegex(server.Refused, "ended"):
            desk.customer_token("e2e-1", CUSTOMER)

    def test_grants(self):
        claims = decode_token(server.mint_customer_token(server.AccessToken(SECRET), "e2e-1", CUSTOMER)).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})
        claims = decode_token(support_agent.mint_token(support_agent.AccessToken(SECRET), "e2e-1")).claims
        self.assertEqual((claims["sub"], claims["grants"]["message"]), ("ai-agent", True))


class AppTest(unittest.TestCase):
    def test_passcodes_and_config(self):
        app = server.App(ENV, None, "Set PURPLEUME_API_SECRET")
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            app.queue({"passcode": ENV["ROOM_PASSCODE"]})
        with self.assertRaisesRegex(server.Refused, "Wrong passcode"):
            app.call({"passcode": ENV["STAFF_PASSCODE"]})
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "help.json").write_text('[{"title": "x"}]')
            with self.assertRaisesRegex(ValueError, "title, text"):
                support_agent.Config.from_env(ENV, Path(d))

    def test_http(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(server.App(ENV, None, "x")))
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % httpd.server_address[1]
        try:
            with urllib.request.urlopen(base + "/healthz", timeout=5) as res:
                self.assertEqual(res.status, 200)
            with urllib.request.urlopen(base + "/staff", timeout=5) as res:
                self.assertIn(b"/staff.js", res.read())
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
