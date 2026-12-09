"""Tests without network or keys: pytest (or python -m unittest).

A made-up OpenAI-style server runs on 127.0.0.1 for the chat model (with a
tool call), speech to text and text to speech; the room is a small fake."""

from __future__ import annotations

import array
import asyncio
import io
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from purpleume import decode_token, rtc

import agent
import brain
import server
from speech import Speech

SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"


def tone_wav(seconds=0.3, rate=22050) -> bytes:
    pcm = array.array("h", (int(6000 * math.sin(2 * math.pi * 330 * i / rate)) for i in range(int(seconds * rate)))).tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


class FakeAI:
    """/v1/chat/completions asks for lookup_order once, then answers with the
    tool's result; /v1/audio/transcriptions and /v1/audio/speech answer too."""

    def __init__(self):
        self.requests = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                fake.requests.append((self.path, self.headers.get("authorization"), body))
                if self.path == "/v1/audio/transcriptions":
                    return self.reply({"text": "Where is my order A1001?"})
                if self.path == "/v1/audio/speech":
                    data = tone_wav()
                    self.send_response(200)
                    self.send_header("content-type", "audio/wav")
                    self.send_header("content-length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                req = json.loads(body)
                last = req["messages"][-1]
                if last["role"] == "tool":
                    message = {"role": "assistant", "content": "Your order %s. Anything else?" % last["content"].rstrip(".")}
                else:
                    message = {"role": "assistant", "content": None, "tool_calls": [{"id": "call_1", "type": "function",
                               "function": {"name": "lookup_order", "arguments": json.dumps({"order_id": "a1001"})}}]}
                self.reply({"id": "c1", "object": "chat.completion", "created": 1, "model": req["model"],
                            "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}],
                            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})

            def reply(self, obj):
                data = json.dumps(obj).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.env = {
            "PURPLEUME_API_SECRET": SECRET,
            "OPENAI_BASE_URL": "http://127.0.0.1:%d/v1" % self.httpd.server_address[1],
            "OPENAI_API_KEY": "ai-key",
            "OPENAI_CHAT_MODEL": "gpt-4o-mini",
            "OPENAI_STT_MODEL": "whisper-1",
            "OPENAI_TTS_MODEL": "tts-1",
            "OPENAI_TTS_VOICE": "alloy",
        }

    def chats(self):
        return [json.loads(b) for p, _, b in self.requests if p == "/v1/chat/completions"]

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class Base(unittest.TestCase):
    def setUp(self):
        self.ai = FakeAI()
        self.config = agent.Config.from_env(self.ai.env)

    def tearDown(self):
        self.ai.close()


class ConfigTest(Base):
    def test_complete(self):
        c = self.config
        self.assertEqual((c.brain.model, c.speech.voice, c.speech.base_url, c.speech.api_key), ("gpt-4o-mini", "alloy", c.brain.base_url, "ai-key"))
        self.assertNotIn("ai-key", repr(c))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            agent.Config.from_env({**self.ai.env, "OPENAI_TTS_VOICE": ""})
        with self.assertRaisesRegex(ValueError, "AGENT_VAD_LEVEL"):
            agent.Config.from_env({**self.ai.env, "AGENT_VAD_LEVEL": "0"})

    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "shop-1", "720p")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("shop-1", "agent", "720p"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})


class ToolsTest(unittest.TestCase):
    def test_tools(self):
        self.assertEqual(brain.lookup_order.invoke({"order_id": "a1001"}), "Order A1001: " + brain.ORDERS["A1001"] + ".")
        self.assertIn("no order", brain.lookup_order.invoke({"order_id": "Z9"}))
        self.assertIn("closed", brain.opening_hours.invoke({"day": "Sunday"}))

    def test_trim_keeps_tool_calls_with_their_question(self):
        msgs = [HumanMessage("q1"), AIMessage("", tool_calls=[{"name": "lookup_order", "args": {}, "id": "1"}]),
                ToolMessage("r", tool_call_id="1"), AIMessage("a1"), HumanMessage("q2"), AIMessage("a2")]
        old = brain.HISTORY
        brain.HISTORY = 5
        try:
            self.assertEqual([m.content for m in brain._trim(msgs)], ["q2", "a2"])
        finally:
            brain.HISTORY = old

    def test_sentences(self):
        self.assertEqual(agent.sentences("Yes. It ships tomorrow! 明日です。ok"), ["Yes.", "It ships tomorrow!", "明日です。", "ok"])


class BrainTest(Base):
    def test_tool_call_and_memory(self):
        b = brain.Brain(self.config.brain)

        async def go():
            first = await b.answer("Where is my order A1001?", "guest-1")
            second = await b.answer("And A1002?", "guest-1")
            return first, second

        first, second = asyncio.run(go())
        self.assertEqual(first, "Your order Order A1001: " + brain.ORDERS["A1001"] + ". Anything else?")
        chats = self.ai.chats()
        self.assertEqual(len(chats), 4)  # a tool call and an answer, twice
        self.assertEqual(sorted(t["function"]["name"] for t in chats[0]["tools"]), ["lookup_order", "opening_hours"])
        self.assertEqual(chats[0]["messages"][0], {"role": "system", "content": brain.PROMPT})
        self.assertEqual(chats[1]["messages"][-1]["role"], "tool")
        # The second question carries the first turn, tool call included.
        self.assertEqual([m["role"] for m in chats[2]["messages"]], ["system", "user", "assistant", "tool", "assistant", "user"])
        self.assertEqual(self.ai.requests[0][1], "Bearer ai-key")


class FakeRoom:
    def __init__(self, failures=0):
        self.failures, self.sent = failures, []

    async def send_message(self, payload, *, topic=None, to=None):
        if self.failures:
            self.failures -= 1
            raise rtc.RTCError("not_connected", "opening")
        self.sent.append((topic, json.loads(payload)))
        return rtc.SentMessage(recipients=1)


class FakeVoice:
    def __init__(self):
        self.pushed = []

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass

    def clear(self):
        return 0.0


class VoiceAgentTest(Base):
    def make(self, room):
        voice = FakeVoice()
        speech = Speech(self.config.speech)
        return agent.VoiceAgent(room, voice, brain.Brain(self.config.brain), speech, self.config), voice, speech  # type: ignore[arg-type]

    def test_spoken_turn(self):
        room = FakeRoom(failures=1)

        async def go():
            a, voice, speech = self.make(room)
            loud = array.array("h", (int(8000 * math.sin(i / 3)) for i in range(agent.RATE))).tobytes()
            await a._heard(loud, "guest-1")
            await speech.close()
            return voice

        voice = asyncio.run(go())
        self.assertEqual(len(voice.pushed), 2)  # two sentences, two pieces of speech
        self.assertAlmostEqual(len(voice.pushed[0]) / 2 / agent.RATE, 0.3, places=2)  # resampled to 24 kHz
        captions = [b for t, b in room.sent if t == "transcript"]
        self.assertEqual(captions[0], {"segment": "agent-1", "text": "Where is my order A1001?", "final": True, "speaker": "guest-1"})
        self.assertTrue(captions[-1]["final"] and captions[-1]["text"].startswith("Your order Order A1001"))
        self.assertNotIn("speaker", captions[-1])  # the agent's own line
        states = [b["state"] for t, b in room.sent if t == "agent.state"]
        self.assertEqual(states[0], "thinking")
        self.assertIn("speaking", states)
        speech_request = [json.loads(b) for p, _, b in self.ai.requests if p == "/v1/audio/speech"][0]
        self.assertEqual((speech_request["model"], speech_request["voice"]), ("tts-1", "alloy"))

    def test_typed_question(self):
        room = FakeRoom()

        async def go():
            a, voice, speech = self.make(room)
            sender = rtc.MessageSender(sid="PA_1", identity="guest-2")
            import datetime
            now = datetime.datetime.now(datetime.timezone.utc)
            a.on_message(room, rtc.Message(payload=json.dumps({"text": "Is A1002 shipped?"}), topic="agent.ask", sender=sender, sent_at=now))  # type: ignore[arg-type]
            a.on_message(room, rtc.Message(payload="{}", topic="chat", sender=sender, sent_at=now))  # type: ignore[arg-type]
            await a._reply
            await speech.close()

        asyncio.run(go())
        self.assertEqual(room.sent[0][1]["text"], "Is A1002 shipped?")
        self.assertEqual(room.sent[0][1]["speaker"], "guest-2")
        self.assertFalse(any(p == "/v1/audio/transcriptions" for p, _, _ in self.ai.requests))

    def test_interruption(self):
        room = FakeRoom()

        async def go():
            a, voice, speech = self.make(room)
            cleared = []
            voice.clear = lambda: cleared.append(1) or 1.5  # type: ignore[method-assign]
            started = asyncio.Event()

            async def long_answer():
                started.set()
                await asyncio.sleep(30)

            a.reply(long_answer())
            await started.wait()
            reply = a._reply
            await a.interrupt()  # somebody started to speak
            await asyncio.gather(reply, return_exceptions=True)
            await speech.close()
            return reply, cleared

        reply, cleared = asyncio.run(asyncio.wait_for(go(), 10))
        self.assertTrue(reply.cancelled())
        self.assertEqual(cleared, [1])  # the sound not yet played is dropped
        self.assertEqual(room.sent[-1], ("agent.state", {"state": "listening"}))


class UtterancesTest(unittest.TestCase):
    def test_start_then_sound(self):
        u = agent.Utterances(500)
        size = int(agent.RATE * agent.CHUNK) * 2
        pcm = bytes(agent.RATE) + array.array("h", (int(8000 * math.sin(i / 3)) for i in range(agent.RATE))).tobytes() + bytes(agent.RATE * 2)
        events = [e for e in (u.feed(pcm[i : i + size]) for i in range(0, len(pcm), size)) if e is not None]
        self.assertEqual(events[0], "start")
        self.assertIsInstance(events[1], bytes)
        self.assertGreater(len(events[1]) / 2 / agent.RATE, 1.0)


class FakeAgents:
    def __init__(self):
        self.started, self.stopped = [], []

    def start(self, room):
        self.started.append(room)
        return True

    def stop(self, room):
        self.stopped.append(room)
        return True

    def rooms(self):
        return list(self.started)


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.agents = FakeAgents()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(PASSCODE, None, self.agents))  # type: ignore[arg-type]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def call(self, path, body=None, auth=True):
        headers = {"authorization": "Bearer " + PASSCODE} if auth else {}
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, headers=headers)
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read())

    def test_routes(self):
        self.assertEqual(self.call("/healthz", auth=False)[0], 200)
        self.assertEqual(self.call("/api/agent", {"room": "shop-1"}, auth=False)[0], 401)
        self.assertEqual(self.call("/api/agent", {"room": "shop 1"})[0], 400)
        self.assertEqual(self.call("/api/agent", {"room": "shop-1"}), (202, {"room": "shop-1", "identity": "agent", "started": True}))
        self.assertEqual(self.call("/api/agent"), (200, {"rooms": ["shop-1"]}))
        self.assertEqual(self.call("/api/agent/stop", {"room": "shop-1"})[0], 200)
        self.assertEqual(self.agents.stopped, ["shop-1"])


if __name__ == "__main__":
    unittest.main()
