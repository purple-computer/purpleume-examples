"""Tests without network or keys: python -m unittest (or pytest).

The OpenAI-style endpoints are replaced by httpx.MockTransport, and the room
and the camera by small fakes."""

from __future__ import annotations

import array
import asyncio
import base64
import datetime
import io
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import av
import httpx
from purpleume import decode_token, rtc

import describer
import server
from llm import LLM, to_jpeg

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {"PURPLEUME_API_SECRET": SECRET, "OPENAI_API_KEY": "sk-test"}


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def i420(width: int, height: int) -> bytes:
    cw, ch = (width + 1) // 2, (height + 1) // 2
    return bytes((x * 7) % 256 for x in range(width * height)) + bytes([128]) * (cw * ch * 2)


def jpeg_size(data: bytes):
    with av.open(io.BytesIO(data), "r") as container:
        frame = next(container.decode(video=0))
        return frame.width, frame.height


def message(identity, body, topic=describer.ASK_TOPIC):
    return rtc.Message(payload=json.dumps(body), topic=topic, sender=rtc.MessageSender(sid="PA_x", identity=identity),
                       sent_at=datetime.datetime.now(datetime.timezone.utc))


class FakeFrame:
    def __init__(self, width=640, height=480):
        self.width, self.height = width, height

    def to_i420(self):
        return i420(self.width, self.height)


class FakePublication:
    source = "camera"

    def __init__(self):
        self.concealed = False
        self.quality = "auto"

    def set_quality(self, quality):
        self.quality = quality


class FakeStream:
    def __init__(self, frames):
        self.frames, self.closed = list(frames), False

    def close(self):
        self.closed = True

    def __aiter__(self):
        return self

    async def __anext__(self):
        if not self.frames:
            await asyncio.sleep(3600)  # a camera that sends nothing
        return self.frames.pop(0)


class FakeCamera(rtc.RemoteVideoTrack):
    def __init__(self, frames=None):  # no super().__init__: a fake without a room
        self.publication_ = FakePublication()
        self.frames = frames if frames is not None else [FakeFrame()]
        self.streams = []

    @property
    def publication(self):
        return self.publication_

    @property
    def ended(self):
        return False

    def stream(self):
        s = FakeStream(self.frames)
        self.streams.append(s)
        return s


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))


class FakeAudio:
    def __init__(self):
        self.pushed = []

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass

    def clear(self):
        return 0.0


def openai(seen):
    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": "What does this label say?"})
        if request.url.path == "/v1/chat/completions":
            body = json.loads(request.content)
            n = sum(1 for m in body["messages"] if m["role"] == "user")
            return httpx.Response(200, json={"choices": [{"message": {"content": "Answer %d: oat milk, one litre." % n}}]})
        if request.url.path == "/v1/audio/speech":
            return httpx.Response(200, content=tone(0.2))
        return httpx.Response(404)
    return handle


class ConfigTest(unittest.TestCase):
    def test_defaults(self):
        c = describer.Config.from_env(ENV)
        self.assertEqual((c.llm.stt_model, c.llm.vision_model, c.llm.tts_model, c.llm.tts_voice),
                         ("gpt-4o-mini-transcribe", "gpt-4o-mini", "gpt-4o-mini-tts", "alloy"))
        self.assertEqual(c.follow_up, 60.0)
        self.assertNotIn("sk-test", repr(c.llm))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            describer.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_API_KEY"):
            describer.Config.from_env({"PURPLEUME_API_SECRET": SECRET})
        with self.assertRaisesRegex(ValueError, "FOLLOW_UP_SECONDS"):
            describer.Config.from_env({**ENV, "FOLLOW_UP_SECONDS": "soon"})


class PictureTest(unittest.TestCase):
    def test_jpeg_of_an_odd_size(self):
        data = to_jpeg(i420(641, 361), 641, 361)
        self.assertEqual((data[:2], data[-2:]), (b"\xff\xd8", b"\xff\xd9"))
        self.assertEqual(jpeg_size(data), (640, 360))

    def test_a_large_picture_is_made_smaller(self):
        self.assertEqual(jpeg_size(to_jpeg(i420(1920, 1080), 1920, 1080)), (1024, 576))

    def test_request(self):
        llm = LLM(describer.Config.from_env(ENV).llm)
        body = llm.request("What is this?", b"\xff\xd8jpeg", "1280x720", [{"role": "user", "content": "Before"}])
        messages = body["messages"]
        self.assertEqual([m["role"] for m in messages], ["system", "user", "user"])
        text, picture = messages[-1]["content"]
        self.assertIn("What is this?", text["text"])
        self.assertIn("1280x720", text["text"])
        self.assertEqual(picture["image_url"]["url"], "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8jpeg").decode())


class DescriberTest(unittest.TestCase):
    def setUp(self):
        self.config = describer.Config.from_env(ENV)
        self.room, self.audio, self.seen = FakeRoom(), FakeAudio(), []

    def make(self, camera):
        d = describer.Describer(self.room, self.audio, self.config,  # type: ignore[arg-type]
                                llm=LLM(self.config.llm, transport=httpx.MockTransport(openai(self.seen))))
        if camera is not None:
            d.on_track(camera)
        return d

    def paths(self):
        return [r.url.path.rsplit("/", 2)[-2] + "/" + r.url.path.rsplit("/", 1)[-1] for r in self.seen]

    def test_spoken_question_and_a_follow_up(self):
        camera = FakeCamera()

        async def go():
            d = self.make(camera)
            d.on_message(message("user-abcdef", {"state": "start"}))
            d._recording += tone(1.5)  # what _listen keeps while the button is held
            d.on_message(message("user-abcdef", {"state": "end"}))
            await d._answer
            d.on_message(message("user-abcdef", {"text": "And the price?"}))
            await d._answer
            await d.close()

        asyncio.run(go())
        self.assertEqual(camera.publication.quality, "high")
        self.assertEqual(len(camera.streams), 1)  # one picture for both questions
        self.assertTrue(camera.streams[0].closed)  # no decoding between questions
        self.assertEqual(self.paths(), ["audio/transcriptions", "chat/completions", "audio/speech",
                                        "chat/completions", "audio/speech"])
        follow_up = json.loads(self.seen[3].content)["messages"]
        self.assertEqual([m["role"] for m in follow_up], ["system", "user", "assistant", "user"])
        self.assertEqual(follow_up[1]["content"], "What does this label say?")
        captions = [(b.get("speaker"), b["text"]) for t, b in self.room.sent if t == "transcript"]
        self.assertEqual(captions, [("user-abcdef", "What does this label say?"), (None, "Answer 1: oat milk, one litre."),
                                    ("user-abcdef", "And the price?"), (None, "Answer 2: oat milk, one litre.")])
        self.assertEqual(sum(len(p) for p in self.audio.pushed), 2 * len(tone(0.2)))
        self.assertEqual([b["state"] for t, b in self.room.sent if t == "agent.state"][-1], "listening")

    def test_a_new_picture_after_the_follow_up_time(self):
        camera = FakeCamera(frames=[FakeFrame(), FakeFrame()])

        async def go():
            d = self.make(camera)
            d.on_message(message("user-abcdef", {"text": "What is this?"}))
            await d._answer
            d.answered -= 120  # two minutes later
            d.on_message(message("user-abcdef", {"text": "And now?"}))
            await d._answer
            await d.close()

        asyncio.run(go())
        self.assertEqual(len(camera.streams), 2)
        self.assertEqual([m["role"] for m in json.loads(self.seen[-2].content)["messages"]], ["system", "user"])

    def test_a_concealed_picture_is_never_described(self):
        camera = FakeCamera()
        camera.publication.concealed = True

        async def go():
            d = self.make(camera)
            describer.PICTURE_WAIT = 0.2
            d.on_message(message("user-abcdef", {"text": "What is this?"}))
            await d._answer
            await d.close()

        try:
            asyncio.run(go())
        finally:
            describer.PICTURE_WAIT = 5.0
        self.assertNotIn("chat/completions", self.paths())
        self.assertIn("I cannot see the camera", [b["text"] for t, b in self.room.sent if t == "transcript"][-1])

    def test_a_tap_and_other_messages_are_ignored(self):
        async def go():
            d = self.make(FakeCamera())
            d.on_message(message("user-abcdef", {"state": "start"}))
            d.on_message(message("user-abcdef", {"state": "end"}))  # nothing recorded
            await d._answer
            d.on_message(message("user-abcdef", {"text": "hi"}, topic="chat"))
            d.on_message(message("user-abcdef", ["not", "an", "object"]))
            await d.close()

        asyncio.run(go())
        self.assertEqual(self.seen, [])


class TokenTest(unittest.TestCase):
    def test_describer_token(self):
        claims = decode_token(describer.mint_token(describer.AccessToken(SECRET), "describe-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("describe-1", "describer", "720p"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_user_token(self):
        claims = decode_token(server.mint_user_token(describer.AccessToken(SECRET), "describe-1", "user-abcdef")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": True})
        self.assertEqual((claims["maxResolution"], claims["exp"] - claims["iat"]), ("720p", 600))

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)


class FakeSessions:
    def __init__(self):
        self.started = []

    def start(self):
        self.started.append(True)
        return "describe-%d" % len(self.started)

    def active(self, room):
        return room == "describe-1"


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.sessions = FakeSessions()
        handler = server.make_handler(PASSCODE, describer.Config.from_env(ENV), None, self.sessions)  # type: ignore[arg-type]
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
        self.assertEqual((body["room"], body["describer"]), ("describe-1", "describer"))
        self.assertEqual(decode_token(body["token"]).claims["sub"], body["identity"])
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "describe-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "describe-1", "identity": "describer"})[0], 404)
        self.assertEqual(len(self.sessions.started), 1)


if __name__ == "__main__":
    unittest.main()
