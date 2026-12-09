"""Tests without network or keys: python -m unittest (or pytest).

A made-up Realtime server runs on 127.0.0.1 (a WebSocket that speaks the
events of the Realtime API), and the room is replaced by small fakes."""

from __future__ import annotations

import array
import asyncio
import base64
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from typing import Any, Dict, List

from purpleume import decode_token
from websockets.asyncio.server import serve

import agent
import server
from realtime import Realtime, RealtimeConfig

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"

ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_API_KEY": "openai-key",
    "OPENAI_REALTIME_MODEL": "gpt-realtime",
    "OPENAI_TRANSCRIBE_MODEL": "gpt-4o-mini-transcribe",
}


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


class FakeRealtime:
    """Answers each turn like the Realtime API: once it has heard 0.5 seconds,
    it reports the turn, its transcript, and an answer as audio and text deltas."""

    def __init__(self) -> None:
        self.received: List[Dict[str, Any]] = []
        self.headers: Dict[str, str] = {}
        self.path = ""

    async def handler(self, ws: Any) -> None:
        self.headers = dict(ws.request.headers)
        self.path = ws.request.path
        heard = 0
        async for raw in ws:
            event = json.loads(raw)
            self.received.append(event)
            if event["type"] != "input_audio_buffer.append":
                continue
            heard += len(base64.b64decode(event["audio"]))
            if heard < 24000:  # 0.5 seconds of 16-bit PCM at 24 kHz
                continue
            heard = 0
            n = sum(1 for e in self.received if e["type"] == "input_audio_buffer.append")
            item = "item_%d" % n
            for out in (
                {"type": "input_audio_buffer.speech_started", "item_id": "in_%d" % n},
                {"type": "input_audio_buffer.speech_stopped", "item_id": "in_%d" % n},
                {"type": "conversation.item.input_audio_transcription.completed", "item_id": "in_%d" % n,
                 "transcript": "What time is it?"},
                {"type": "response.created", "response": {"id": "resp_%d" % n}},
                {"type": "response.output_audio_transcript.delta", "item_id": item, "delta": "It is noon."},
                {"type": "response.output_audio.delta", "item_id": item, "delta": base64.b64encode(tone(0.2)).decode()},
                {"type": "response.output_audio_transcript.delta", "item_id": item, "delta": " Anything else?"},
                {"type": "response.output_audio.delta", "item_id": item, "delta": base64.b64encode(tone(0.2)).decode()},
                {"type": "response.output_audio_transcript.done", "item_id": item, "transcript": "It is noon. Anything else?"},
                {"type": "response.done", "response": {"id": "resp_%d" % n, "status": "completed"}},
            ):
                await ws.send(json.dumps(out))


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))


class FakeVoice:
    def __init__(self, queued=0.0):
        self.pushed: List[bytes] = []
        self.queued = queued
        self.cleared = 0

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass

    def clear(self):
        self.cleared += 1
        dropped, self.queued = self.queued, 0.0
        return dropped


class FakeSession:
    def __init__(self):
        self.truncated = []

    async def truncate(self, item_id, heard_ms):
        self.truncated.append((item_id, heard_ms))


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = agent.Config.from_env(ENV)
        self.assertEqual(c.realtime.url, "wss://api.openai.com/v1/realtime?model=gpt-realtime")
        self.assertEqual((c.realtime.voice, c.realtime.transcribe_model), ("marin", "gpt-4o-mini-transcribe"))
        self.assertNotIn("openai-key", repr(c.realtime))

    def test_base_url(self):
        c = RealtimeConfig.from_env({**ENV, "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1/"})
        self.assertEqual(c.url, "ws://127.0.0.1:8000/v1/realtime?model=gpt-realtime")
        with self.assertRaisesRegex(ValueError, "OPENAI_BASE_URL"):
            RealtimeConfig.from_env({**ENV, "OPENAI_BASE_URL": "api.openai.com"})

    def test_missing(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "complete API key"):
            agent.Config.from_env({**ENV, "PURPLEUME_API_SECRET": "pum_sk_x"})
        with self.assertRaisesRegex(ValueError, "OPENAI_API_KEY"):
            agent.Config.from_env({**ENV, "OPENAI_API_KEY": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_REALTIME_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_REALTIME_MODEL": ""})

    def test_session(self):
        s = RealtimeConfig.from_env({**ENV, "AGENT_PROMPT": "Be brief."}).session()
        self.assertEqual(s["type"], "session.update")
        self.assertEqual(s["session"]["instructions"], "Be brief.")
        audio = s["session"]["audio"]
        self.assertEqual(audio["input"]["format"], {"type": "audio/pcm", "rate": 24000})
        self.assertEqual(audio["input"]["turn_detection"]["type"], "server_vad")
        self.assertEqual(audio["input"]["transcription"], {"model": "gpt-4o-mini-transcribe"})
        self.assertEqual(audio["output"]["voice"], "marin")
        no_captions = RealtimeConfig.from_env({**ENV, "OPENAI_TRANSCRIBE_MODEL": ""}).session()
        self.assertNotIn("transcription", no_captions["session"]["audio"]["input"])


class BridgeTest(unittest.TestCase):
    def test_a_turn_through_the_made_up_server(self):
        fake = FakeRealtime()
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            async with serve(fake.handler, "127.0.0.1", 0) as ws_server:
                port = ws_server.sockets[0].getsockname()[1]
                config = RealtimeConfig.from_env({**ENV, "OPENAI_BASE_URL": "http://127.0.0.1:%d/v1" % port})
                async with Realtime(config) as session:
                    bridge = agent.Bridge(room, voice, session)  # type: ignore[arg-type]
                    bridge.caller = "guest-abc123"
                    receiving = asyncio.create_task(bridge.receive())
                    sound = tone(0.5)
                    for i in range(0, len(sound), 4800):  # in pieces of 0.1 seconds
                        await session.append(sound[i : i + 4800])
                    for _ in range(250):  # until the answer has been played
                        if [b["state"] for t, b in room.sent if t == "agent.state"].count("listening") == 2:
                            break
                        await asyncio.sleep(0.02)
                    receiving.cancel()
                    await asyncio.gather(receiving, return_exceptions=True)

        asyncio.run(asyncio.wait_for(go(), 10))
        self.assertEqual(fake.path, "/v1/realtime?model=gpt-realtime")
        self.assertEqual(fake.headers.get("authorization"), "Bearer openai-key")
        self.assertEqual(fake.received[0]["type"], "session.update")
        self.assertEqual(len(voice.pushed), 2)
        self.assertEqual(sum(len(p) for p in voice.pushed), len(tone(0.2)) * 2)
        states = [b["state"] for t, b in room.sent if t == "agent.state"]
        self.assertEqual(states, ["listening", "thinking", "speaking", "listening"])
        transcripts = [b for t, b in room.sent if t == "transcript"]
        self.assertEqual(transcripts[0], {"segment": "1", "text": "What time is it?", "final": True, "speaker": "guest-abc123"})
        self.assertEqual(transcripts[1], {"segment": "2", "text": "It is noon.", "final": False})
        self.assertEqual(transcripts[-1], {"segment": "2", "text": "It is noon. Anything else?", "final": True})

    def test_interruption_truncates_what_was_not_heard(self):
        room, voice, session = FakeRoom(), FakeVoice(), FakeSession()
        bridge = agent.Bridge(room, voice, session)  # type: ignore[arg-type]

        async def go():
            for _ in range(10):  # 2 seconds of answer
                await bridge.handle({"type": "response.output_audio.delta", "item_id": "item_1",
                                     "delta": base64.b64encode(tone(0.2)).decode()})
            voice.queued = 1.5  # of which 1.5 seconds were not played yet
            await bridge.handle({"type": "input_audio_buffer.speech_started"})
            # Quiet: nothing to clear and nothing to truncate.
            await bridge.handle({"type": "input_audio_buffer.speech_started"})

        asyncio.run(go())
        self.assertEqual(voice.cleared, 1)
        self.assertEqual(session.truncated, [("item_1", 500)])
        self.assertEqual([b["state"] for t, b in room.sent if t == "agent.state"], ["speaking", "listening", "listening"])

    def test_beta_event_names(self):
        room, voice = FakeRoom(), FakeVoice()
        bridge = agent.Bridge(room, voice, FakeSession())  # type: ignore[arg-type]

        async def go():
            await bridge.handle({"type": "response.audio.delta", "item_id": "i", "delta": base64.b64encode(tone(0.1)).decode()})
            await bridge.handle({"type": "response.audio_transcript.done", "item_id": "i", "transcript": "Hi."})

        asyncio.run(go())
        self.assertEqual(len(voice.pushed), 1)
        self.assertEqual([b["text"] for t, b in room.sent if t == "transcript"], ["Hi."])

    def test_wrong_key(self):
        async def refuse(ws):
            await ws.close(4001, "invalid_api_key")

        async def go():
            async with serve(refuse, "127.0.0.1", 0) as ws_server:
                port = ws_server.sockets[0].getsockname()[1]
                config = RealtimeConfig.from_env({**ENV, "OPENAI_BASE_URL": "http://127.0.0.1:%d/v1" % port})
                async with Realtime(config) as session:
                    async for _ in session.events():
                        pass

        with self.assertRaises(Exception):
            asyncio.run(asyncio.wait_for(go(), 10))


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "realtime-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("realtime-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "realtime-1", "guest-abcdef")).claims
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

    def start(self):
        if len(self.started) >= self.limit:
            raise server.Refused(503, "Every agent is busy. Try again in a minute.")
        self.started.append(True)
        return "realtime-%d" % len(self.started)

    def active(self, room):
        return room == "realtime-1"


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
        self.assertEqual(self.call("/.env")[0], 404)

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong"})[0], 401)
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"]), ("realtime-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("realtime-1", body["identity"]))
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)  # the one agent is busy
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "realtime-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "realtime-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "realtime-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "realtime-1", "identity": "agent"})[0], 404)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set OPENAI_API_KEY", None)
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
