"""Tests without keys: python -m unittest (or pytest).

Gemini Live is replaced by a small WebSocket server on 127.0.0.1 that
answers like BidiGenerateContent, and the room, the voice and the tracks by
small fakes. No request leaves this machine."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from typing import List

from PIL import Image
from purpleume import AccessToken, decode_token
from websockets.asyncio.server import ServerConnection, serve

import agent
import server
from gemini import Event, GeminiConfig, Session, jpeg, parse

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {"PURPLEUME_API_SECRET": SECRET, "GEMINI_API_KEY": "gm-test-key", "GEMINI_MODEL": "gemini-live-test"}
PCM = bytes(4800)  # 0.1 s of 24 kHz silence


class FakeGemini:
    """Answers like the Live API: setupComplete after the setup message, and
    once it has a frame and some audio, a turn that names the frame's size."""

    def __init__(self, sessions_that_close_at_once: int = 0) -> None:
        self.keys: List[str] = []
        self.setups: List[dict] = []
        self.audio = 0
        self.frames: List[bytes] = []
        self.close_at_once = sessions_that_close_at_once

    async def handle(self, ws: ServerConnection) -> None:
        self.keys.append(ws.request.headers.get("x-goog-api-key", ""))
        self.setups.append(json.loads(await ws.recv()))
        await ws.send(json.dumps({"setupComplete": {}}))
        if self.close_at_once or self.frames:  # after its one answer, every session ends at once
            self.close_at_once = max(0, self.close_at_once - 1)
            await ws.close(1011, "quota")
            return
        answered = False
        async for raw in ws:
            m = json.loads(raw)["realtimeInput"]
            if "audio" in m:
                self.audio += len(base64.b64decode(m["audio"]["data"]))
            else:
                self.frames.append(base64.b64decode(m["video"]["data"]))
            if self.frames and self.audio >= 3200 and not answered:
                answered = True
                size = "%dx%d" % Image.open(io.BytesIO(self.frames[-1])).size
                for message in (
                    {"serverContent": {"inputTranscription": {"text": "What is"}}},
                    {"serverContent": {"inputTranscription": {"text": " this?"}}},
                    {"serverContent": {"modelTurn": {"parts": [{"inlineData": {"mimeType": "audio/pcm;rate=24000",
                                                                               "data": base64.b64encode(PCM).decode()}}]}}},
                    {"serverContent": {"outputTranscription": {"text": "A picture of " + size + "."}}},
                    {"serverContent": {"turnComplete": True}},
                ):
                    await ws.send(json.dumps(message))
                await ws.close()


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = agent.Config.from_env({**ENV, "GEMINI_VOICE": "Puck"})
        self.assertEqual((c.gemini.model, c.frames_per_second), ("models/gemini-live-test", 1.0))
        setup = c.gemini.setup()["setup"]
        self.assertEqual(setup["generationConfig"]["responseModalities"], ["AUDIO"])
        self.assertEqual(setup["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"], "Puck")
        self.assertIn("inputAudioTranscription", setup)
        self.assertIn("outputAudioTranscription", setup)
        self.assertIn("contextWindowCompression", setup)

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "GEMINI_MODEL"):
            agent.Config.from_env({**ENV, "GEMINI_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "GEMINI_LIVE_URL"):
            agent.Config.from_env({**ENV, "GEMINI_LIVE_URL": "https://example.com"})
        with self.assertRaisesRegex(ValueError, "FRAMES_PER_SECOND"):
            agent.Config.from_env({**ENV, "FRAMES_PER_SECOND": "30"})

    def test_key_stays_out_of_repr(self):
        self.assertNotIn("gm-test-key", repr(GeminiConfig.from_env(ENV)))


class ParseTest(unittest.TestCase):
    def test_messages(self):
        e = parse(json.dumps({"serverContent": {"modelTurn": {"parts": [
            {"inlineData": {"mimeType": "audio/pcm;rate=24000", "data": base64.b64encode(b"\x01\x02").decode()}},
            {"text": "not spoken"}]}, "outputTranscription": {"text": "Hi"}}}))
        self.assertEqual((e.audio, e.said, e.turn_complete), (b"\x01\x02", "Hi", False))
        self.assertTrue(parse('{"serverContent": {"interrupted": true}}').interrupted)
        self.assertTrue(parse('{"goAway": {"timeLeft": "10s"}}').go_away)
        self.assertEqual(parse('{"usageMetadata": {}}'), Event())

    def test_jpeg(self):
        rgb = bytes([200, 30, 30]) * (1280 * 720)
        picture = jpeg(rgb, 1280, 720)
        self.assertEqual(Image.open(io.BytesIO(picture)).size, (768, 432))  # longest side 768
        self.assertEqual(picture[:2], b"\xff\xd8")


class FakeRoom:
    def __init__(self):
        self.participants = [type("P", (), {"identity": "user-abc123"})()]
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))


class FakeVoice:
    def __init__(self):
        self.pushed, self.cleared = [], 0

    async def push(self, pcm):
        self.pushed.append(pcm)

    def clear(self):
        self.cleared += 1
        return 0.0


class Chunk:
    def __init__(self, data):
        self.data = data


class Frame:
    width, height = 640, 360

    def to_rgb(self):
        return bytes([20, 120, 220]) * (self.width * self.height)


class FakeStream:
    def __init__(self, items, delay=0.0, hold=0.0):
        self.items, self.delay, self.hold, self.closed = list(items), delay, hold, False

    def __aiter__(self):
        return self

    async def __anext__(self):
        await asyncio.sleep(self.delay)
        if not self.items:
            await asyncio.sleep(self.hold)
            raise StopAsyncIteration
        return self.items.pop(0)

    def close(self):
        self.closed = True


class FakeTrack:
    def __init__(self, stream):
        self.s = stream

    def stream(self, *rate):
        return self.s


class ConverseTest(unittest.TestCase):
    def run_agent(self, fake, frames=3):
        room, voice = FakeRoom(), FakeVoice()
        config = agent.Config.from_env(ENV)

        async def go():
            async with serve(fake.handle, "127.0.0.1", 0) as ws_server:
                url = "ws://127.0.0.1:%d/live" % ws_server.sockets[0].getsockname()[1]
                c = agent.Config(config.api_secret, GeminiConfig.from_env({**ENV, "GEMINI_LIVE_URL": url}), 5.0)
                a = agent.Agent(room, voice, c)  # type: ignore[arg-type]
                camera = FakeTrack(FakeStream([Frame() for _ in range(frames)], delay=0.25, hold=2))
                a.watch(camera)  # type: ignore[arg-type]
                tasks = [asyncio.create_task(a.hear(FakeTrack(FakeStream([Chunk(bytes(640))] * 30, delay=0.01, hold=2)))),  # type: ignore[arg-type]
                         asyncio.create_task(a.look(camera))]  # type: ignore[arg-type]
                try:
                    await asyncio.wait_for(a.converse(), 10)
                except RuntimeError as e:
                    return a, str(e)
                finally:
                    for t in tasks:
                        t.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                return a, None

        return room, voice, asyncio.run(go())

    def test_a_question_about_the_camera(self):
        fake = FakeGemini()
        room, voice, (a, error) = self.run_agent(fake)
        self.assertIn("three sessions", error)  # the fake answers once; then every new session ends at once
        self.assertEqual(fake.keys[0], "gm-test-key")
        self.assertEqual(fake.setups[0]["setup"]["model"], "models/gemini-live-test")
        self.assertGreaterEqual(fake.audio, 3200)
        self.assertEqual(Image.open(io.BytesIO(fake.frames[0])).size, (640, 360))
        self.assertEqual(voice.pushed, [PCM])
        transcripts = [b for t, b in room.sent if t == "transcript"]
        finals = {b["segment"]: b for b in transcripts if b["final"]}
        self.assertEqual(finals["q-0"]["text"], "What is this?")
        self.assertEqual(finals["q-0"]["speaker"], "user-abc123")
        self.assertEqual(finals["a-0"]["text"], "A picture of 640x360.")
        self.assertNotIn("speaker", finals["a-0"])  # the agent's own words
        states = [b["state"] for t, b in room.sent if t == "agent.state"]
        self.assertEqual(states[:3], ["listening", "speaking", "listening"])

    def test_sessions_that_end_at_once(self):
        fake = FakeGemini(sessions_that_close_at_once=3)
        _, _, (_, error) = self.run_agent(fake, frames=0)
        self.assertIn("three sessions", error)
        self.assertEqual(len(fake.setups), 3)

    def test_interrupted(self):
        room, voice = FakeRoom(), FakeVoice()
        a = agent.Agent(room, voice, agent.Config.from_env(ENV))  # type: ignore[arg-type]

        async def go():
            await a.answer(Event(audio=PCM))
            await a.answer(Event(interrupted=True))

        asyncio.run(go())
        self.assertEqual(voice.cleared, 1)

    def test_only_the_newest_video(self):
        a = agent.Agent(FakeRoom(), FakeVoice(), agent.Config.from_env(ENV))  # type: ignore[arg-type]
        sent = []

        class Recorder:
            async def send_frame(self, picture):
                sent.append(picture)

        a.session = Recorder()  # type: ignore[assignment]
        camera, screen = FakeTrack(FakeStream([Frame()] * 3)), FakeTrack(FakeStream([Frame()] * 3))
        a.watch(camera)  # type: ignore[arg-type]
        a.watch(screen)  # type: ignore[arg-type]
        asyncio.run(a.look(camera))  # type: ignore[arg-type]
        self.assertEqual(sent, [])  # the screen replaced the camera
        asyncio.run(a.look(screen))  # type: ignore[arg-type]
        self.assertEqual(len(sent), 1)  # three frames at once: one a second
        self.assertIsNone(a.video)  # the screen ended


class SessionTest(unittest.TestCase):
    def test_refused_setup(self):
        async def refuse(ws):
            await ws.recv()
            await ws.close(1008, "API key not valid")

        async def go():
            async with serve(refuse, "127.0.0.1", 0) as ws_server:
                url = "ws://127.0.0.1:%d/live" % ws_server.sockets[0].getsockname()[1]
                await Session.open(GeminiConfig.from_env({**ENV, "GEMINI_LIVE_URL": url}))

        with self.assertRaisesRegex(Exception, "API key not valid"):
            asyncio.run(go())


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(AccessToken(SECRET), "vision-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("vision-1", "vision-agent", "720p"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_user_token(self):
        claims = decode_token(server.mint_user_token(AccessToken(SECRET), "vision-1", "user-abcdef")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["camera", "microphone", "screen"], "message": False})
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)


class FakeConversations:
    def __init__(self, limit=1):
        self.started, self.limit = [], limit

    def start(self):
        if len(self.started) >= self.limit:
            raise server.Refused(503, "Every agent is busy. Try again in a minute.")
        self.started.append(True)
        return "vision-%d" % len(self.started)

    def active(self, room):
        return room == "vision-1"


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
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"]), ("vision-1", "vision-agent"))
        self.assertEqual(decode_token(body["token"]).claims["sub"], body["identity"])
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)  # the one agent is busy
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "vision-1", "identity": body["identity"]})
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "vision-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "vision-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "vision-1", "identity": "vision-agent"})[0], 404)


if __name__ == "__main__":
    unittest.main()
