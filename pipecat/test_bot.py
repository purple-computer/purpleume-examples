"""Tests without network or keys: python -m unittest (or pytest).

A made-up OpenAI-compatible server runs on 127.0.0.1 for the speech to text,
the LLM (streamed) and the text to speech, and the room is replaced by small
fakes that feed a tone into the transport and play what comes out."""

from __future__ import annotations

import array
import asyncio
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace
from typing import Any, Dict, List

from pipecat.frames.frames import OutputAudioRawFrame
from pipecat.transports.base_transport import TransportParams
from purpleume import decode_token

import bot
import server
from transport import PurpleumeTransport

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"

bot.quiet_logs()


def tone(seconds: float, rate: int, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


class FakeOpenAI:
    """/v1/audio/transcriptions, /v1/chat/completions (streamed) and /v1/audio/speech."""

    def __init__(self) -> None:
        self.requests: List[Dict[str, Any]] = []
        self.spoken: List[str] = []
        self.authorization = None
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                fake.authorization = self.headers.get("authorization")
                if self.path == "/v1/audio/transcriptions":
                    self.reply(200, "application/json", json.dumps({"text": "What is the weather like?"}).encode())
                elif self.path == "/v1/chat/completions":
                    request = json.loads(body)
                    fake.requests.append(request)
                    chunks = [{"role": "assistant", "content": "It is sunny."}, {"content": " Take a hat."}]
                    events = [{"id": "c1", "object": "chat.completion.chunk", "created": 0, "model": request["model"],
                               "choices": [{"index": 0, "delta": d, "finish_reason": None}]} for d in chunks]
                    events.append({"id": "c1", "object": "chat.completion.chunk", "created": 0, "model": request["model"],
                                   "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
                    data = "".join("data: %s\n\n" % json.dumps(e) for e in events) + "data: [DONE]\n\n"
                    self.reply(200, "text/event-stream", data.encode())
                elif self.path == "/v1/audio/speech":
                    request = json.loads(body)
                    fake.spoken.append(request["input"])
                    self.reply(200, "application/octet-stream", tone(0.3, 24000))  # response_format pcm: 24 kHz
                else:
                    self.reply(404, "application/json", b"{}")

            def reply(self, status: int, kind: str, data: bytes) -> None:
                self.send_response(status)
                self.send_header("content-type", kind)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, format: str, *args: object) -> None:
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base_url = "http://127.0.0.1:%d/v1" % self.httpd.server_address[1]

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


def env(base_url: str) -> Dict[str, str]:
    return {
        "PURPLEUME_API_SECRET": SECRET,
        "OPENAI_BASE_URL": base_url,
        "OPENAI_API_KEY": "model-key",
        "OPENAI_STT_MODEL": "whisper-test",
        "OPENAI_CHAT_MODEL": "gpt-test",
        "OPENAI_TTS_MODEL": "tts-test",
        "OPENAI_TTS_VOICE": "alloy",
    }


ENV = env("https://api.example.com/v1")


class FakeStream:
    """What RemoteAudioTrack.stream() gives: chunks of 20 ms, in real time."""

    def __init__(self, pcm: bytes, rate: int) -> None:
        self.pcm, self.size = pcm, int(rate * 0.02) * 2
        self.closed = False

    def __aiter__(self):
        return self._chunks()

    async def _chunks(self):
        for i in range(0, len(self.pcm), self.size):
            await asyncio.sleep(0.02)
            yield SimpleNamespace(data=self.pcm[i : i + self.size])
        await asyncio.Event().wait()  # then the caller stays quiet in the call

    def close(self) -> None:
        self.closed = True


class FakeTrack:
    def __init__(self, pcm_at, identity="guest-abc123"):
        self.ended = False
        self.participant = SimpleNamespace(identity=identity)
        self.rates: List[int] = []
        self._pcm_at = pcm_at

    def stream(self, rate):
        self.rates.append(rate)
        return FakeStream(self._pcm_at(rate), rate)


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))


class FakeVoice:
    """Plays at once: nothing stays queued."""

    def __init__(self):
        self.pushed: List[bytes] = []
        self.queued = 0.0
        self.cleared = 0

    async def push(self, pcm):
        self.pushed.append(pcm)

    def clear(self):
        self.cleared += 1
        return 0.0


def params() -> TransportParams:
    return TransportParams(audio_in_enabled=True, audio_in_sample_rate=bot.IN_RATE,
                           audio_out_enabled=True, audio_out_sample_rate=bot.OUT_RATE)


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = bot.Config.from_env(ENV)
        self.assertEqual((c.base_url, c.chat_model, c.language, c.vad), ("https://api.example.com/v1", "gpt-test", "en", "silero"))
        self.assertNotIn("model-key", repr(c))
        self.assertNotIn(SECRET, repr(c))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            bot.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "complete API key"):
            bot.Config.from_env({**ENV, "PURPLEUME_API_SECRET": "pum_sk_x"})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICE"):
            bot.Config.from_env({**ENV, "OPENAI_TTS_VOICE": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_BASE_URL"):
            bot.Config.from_env({**ENV, "OPENAI_BASE_URL": "api.example.com"})
        with self.assertRaisesRegex(ValueError, "AGENT_LANGUAGE"):
            bot.Config.from_env({**ENV, "AGENT_LANGUAGE": "klingon"})
        with self.assertRaisesRegex(ValueError, "AGENT_VAD"):
            bot.Config.from_env({**ENV, "AGENT_VAD": "webrtc"})

    def test_level_vad(self):
        vad = bot.LevelVADAnalyzer(500, sample_rate=16000)
        vad.set_sample_rate(16000)
        self.assertEqual(vad.num_frames_required(), 320)
        self.assertEqual(vad.voice_confidence(tone(0.02, 16000)), 1.0)
        self.assertEqual(vad.voice_confidence(bytes(640)), 0.0)


class TransportTest(unittest.TestCase):
    def test_output_paces_and_interruption_clears(self):
        voice = FakeVoice()
        transport = PurpleumeTransport(FakeRoom(), voice, params())  # type: ignore[arg-type]
        out = transport.output()

        async def go():
            voice.queued = 0.05
            ok = await out.write_audio_frame(OutputAudioRawFrame(audio=b"\0\0" * 960, sample_rate=24000, num_channels=1))
            # Waits while more than 0.1 seconds are queued in the room.
            voice.queued = 0.5
            waiting = asyncio.create_task(out.write_audio_frame(
                OutputAudioRawFrame(audio=b"\0\0" * 960, sample_rate=24000, num_channels=1)))
            await asyncio.sleep(0.05)
            self.assertFalse(waiting.done())
            voice.queued = 0.0
            self.assertTrue(await asyncio.wait_for(waiting, 1))
            return ok

        self.assertTrue(asyncio.run(go()))
        self.assertEqual(len(voice.pushed), 2)


class PipelineTest(unittest.TestCase):
    """One turn through the whole pipeline: a tone goes in through the
    transport, the made-up server transcribes it, answers in two streamed
    pieces and speaks the answer, which comes out of the transport."""

    def setUp(self):
        self.fake = FakeOpenAI()
        self.addCleanup(self.fake.close)

    def test_one_turn(self):
        config = bot.Config.from_env({**env(self.fake.base_url), "AGENT_VAD": "level"})
        room, voice = FakeRoom(), FakeVoice()
        track = FakeTrack(lambda rate: tone(1.0, rate) + bytes(int(rate * 1.5) * 2))

        async def go():
            transport = PurpleumeTransport(room, voice, params())  # type: ignore[arg-type]
            transport.offer(track)  # type: ignore[arg-type]
            runner = bot.WorkerRunner(handle_sigint=False)
            await runner.add_workers(bot.build(config, transport))
            running = asyncio.create_task(runner.run())
            try:
                for _ in range(300):  # until the answer has been spoken
                    if any(t == "transcript" and "speaker" not in b for t, b in room.sent):
                        break
                    await asyncio.sleep(0.05)
            finally:
                await runner.cancel()
                await asyncio.wait_for(asyncio.gather(running, return_exceptions=True), 10)

        asyncio.run(asyncio.wait_for(go(), 30))
        self.assertEqual(track.rates, [16000])
        self.assertEqual(self.fake.authorization, "Bearer model-key")
        self.assertEqual(self.fake.requests[0]["model"], "gpt-test")
        self.assertTrue(self.fake.requests[0]["stream"])
        self.assertEqual(self.fake.requests[0]["messages"][0], {"role": "system", "content": bot.PROMPT})
        self.assertEqual(self.fake.requests[0]["messages"][-1], {"role": "user", "content": "What is the weather like?"})
        self.assertTrue(self.fake.spoken)
        self.assertEqual(" ".join(self.fake.spoken), "It is sunny. Take a hat.")
        self.assertGreater(sum(len(p) for p in voice.pushed), 0)
        transcripts = [b for t, b in room.sent if t == "transcript"]
        self.assertEqual(transcripts[0], {"segment": "1", "text": "What is the weather like?", "final": True,
                                          "speaker": "guest-abc123"})
        self.assertEqual(transcripts[1]["text"], "It is sunny. Take a hat.")
        states = [b["state"] for t, b in room.sent if t == "agent.state"]
        self.assertEqual(states[:3], ["listening", "thinking", "speaking"])



class TokenTest(unittest.TestCase):
    def test_bot_token(self):
        claims = decode_token(bot.mint_token(bot.AccessToken(SECRET), "pipecat-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("pipecat-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(bot.AccessToken(SECRET), "pipecat-1", "guest-abcdef")).claims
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
        return "pipecat-%d" % len(self.started)

    def active(self, room):
        return room == "pipecat-1"


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.config = bot.Config.from_env(ENV)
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
        self.assertEqual((body["room"], body["agent"]), ("pipecat-1", "agent"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("pipecat-1", body["identity"]))
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "pipecat-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "pipecat-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "pipecat-1", "identity": "agent"})[0], 404)


if __name__ == "__main__":
    unittest.main()
