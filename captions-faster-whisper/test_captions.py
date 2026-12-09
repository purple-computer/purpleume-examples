"""Tests without network or a model: python -m unittest (or pytest).

Whisper is replaced by a fake that returns fixed text, and the room and its
tracks by small fakes."""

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

from purpleume import AccessToken, decode_token, rtc

import captioner
import server
from whisper import Phrases, WhisperConfig

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {"PURPLEUME_API_SECRET": SECRET, "WHISPER_MODEL": "tiny", "CAPTION_LANGUAGE": "EN"}


def tone(seconds: float, rate: int = 16000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 16000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 16000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = captioner.Config.from_env(ENV)
        self.assertEqual((c.whisper.model, c.whisper.device, c.whisper.language, c.level), ("tiny", "auto", "en", 500))

    def test_defaults(self):
        w = WhisperConfig.from_env({})
        self.assertEqual((w.model, w.compute_type, w.language), ("base", "default", None))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            captioner.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "complete API key secret"):
            captioner.Config.from_env({"PURPLEUME_API_SECRET": "pum_sk_short"})
        with self.assertRaisesRegex(ValueError, "WHISPER_DEVICE"):
            captioner.Config.from_env({**ENV, "WHISPER_DEVICE": "tpu"})
        with self.assertRaisesRegex(ValueError, "CAPTION_VAD_LEVEL"):
            captioner.Config.from_env({**ENV, "CAPTION_VAD_LEVEL": "0"})


class PhrasesTest(unittest.TestCase):
    def test_partials_then_final(self):
        p = Phrases(500)
        events = [e for e in (p.feed(c) for c in chunks(silence(0.5) + tone(2.5) + silence(1))) if e is not None]
        kinds = [k for k, _ in events]
        self.assertEqual(kinds[-1], "final")
        self.assertGreaterEqual(kinds.count("partial"), 2)  # about one a second
        self.assertGreater(len(events[-1][1]) / 2 / 16000, 2.5)  # the whole phrase, with what came before
        self.assertLess(len(events[0][1]), len(events[1][1]))  # each partial is the sound so far

    def test_a_click_is_dropped(self):
        p = Phrases(500)
        events = [e for e in (p.feed(c) for c in chunks(tone(0.1) + silence(1))) if e is not None]
        self.assertEqual(events, [("final", b"")])


class FakeWhisper:
    def __init__(self):
        self.calls = 0

    @property
    def busy(self):
        return False

    async def transcribe(self, pcm):
        self.calls += 1
        seconds = len(pcm) / 2 / 16000
        return ("hello there" if seconds < 2.6 else "hello there, how are you"), "en"


class FakeStream:
    def __init__(self, pcm):
        self._chunks = [type("Chunk", (), {"data": c})() for c in chunks(pcm)]
        self.closed = False

    def __aiter__(self):
        return self

    async def __anext__(self):
        if not self._chunks:
            raise StopAsyncIteration
        await asyncio.sleep(0)
        return self._chunks.pop(0)

    def close(self):
        self.closed = True


class FakeTrack:
    def __init__(self, pcm):
        self.s = FakeStream(pcm)

    def stream(self, rate):
        assert rate == 16000
        return self.s


class SpeakerTest(unittest.TestCase):
    def test_partial_and_final_lines_of_two_phrases(self):
        sent = []

        async def send(segment, text, final, speaker, language):
            sent.append((segment, text, final, speaker, language))

        track = FakeTrack(tone(2.5) + silence(1) + tone(1) + silence(1))

        async def go():
            speaker = captioner.Speaker("user-abc123", FakeWhisper(), send, 500)  # type: ignore[arg-type]
            await speaker.caption(track)  # type: ignore[arg-type]

        asyncio.run(go())
        self.assertTrue(track.s.closed)
        finals = [s for s in sent if s[2]]
        self.assertEqual([f[0] for f in finals], ["user-abc123-0", "user-abc123-1"])
        self.assertEqual(finals[0][1], "hello there, how are you")
        partials = [s for s in sent if not s[2] and s[0] == "user-abc123-0"]
        self.assertGreaterEqual(len(partials), 2)
        # A partial line never comes after the final line of its phrase.
        self.assertLess(sent.index(partials[-1]), sent.index(finals[0]))
        self.assertEqual({s[3] for s in sent}, {"user-abc123"})
        self.assertEqual({s[4] for s in sent}, {"en"})


class FakeRoom:
    def __init__(self, fail=0):
        self.fail, self.sent = fail, []

    async def send_message(self, payload, *, topic=None, to=None):
        if self.fail:
            self.fail -= 1
            raise rtc.RTCError("not_connected", "messages are not open yet")
        self.sent.append((topic, json.loads(payload)))


class SendLineTest(unittest.TestCase):
    def test_transcript_message(self):
        room = FakeRoom(fail=1)  # the first try comes before the message connection is open
        asyncio.run(captioner.send_line(room, "user-abc123-0", "hello", True, "user-abc123", "en"))  # type: ignore[arg-type]
        self.assertEqual(room.sent, [("transcript", {"segment": "user-abc123-0", "text": "hello", "final": True,
                                                     "speaker": "user-abc123", "language": "en"})])


class TokenTest(unittest.TestCase):
    def test_captioner_token(self):
        claims = decode_token(captioner.mint_token(AccessToken(SECRET), "standup")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("standup", "captioner", "720p"))
        self.assertEqual(claims["grants"], {"publish": False, "subscribe": True, "message": True})

    def test_person_token(self):
        claims = decode_token(server.mint_person_token(AccessToken(SECRET), "standup", "user-abcdef", "Aiko")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": False})
        self.assertEqual((claims["name"], claims["exp"] - claims["iat"]), ("Aiko", 600))

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)
        with self.assertRaises(server.Refused) as e:
            server.check_passcode("short", "short")
        self.assertEqual(e.exception.status, 503)


class FakeCaptioners:
    def __init__(self, limit=1):
        self.rooms, self.limit = set(), limit

    def ensure(self, room):
        if room not in self.rooms and len(self.rooms) >= self.limit:
            raise server.Refused(503, "Captions are on in as many rooms as this machine takes.")
        self.rooms.add(room)


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.captioners = FakeCaptioners()
        handler = server.make_handler(PASSCODE, captioner.Config.from_env(ENV), None, self.captioners)  # type: ignore[arg-type]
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
        self.assertEqual(self.call("/app.js")[0], 200)
        self.assertEqual(self.call("/.env")[0], 404)

    def test_token(self):
        ask = {"passcode": PASSCODE, "room": "standup", "name": "Aiko"}
        self.assertEqual(self.call("/api/token", {**ask, "passcode": "wrong"})[0], 401)
        self.assertEqual(self.call("/api/token", {**ask, "room": "Bad Room"})[0], 400)
        self.assertEqual(self.call("/api/token", {**ask, "name": " "})[0], 400)
        status, body = self.call("/api/token", ask)
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual(body["captioner"], "captioner")
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("standup", body["identity"]))
        self.assertEqual(self.captioners.rooms, {"standup"})
        # The SDK asks again with the same identity; the captioner is already there.
        status, again = self.call("/api/token", {**ask, "identity": body["identity"]})
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["sub"], body["identity"])
        self.assertEqual(self.call("/api/token", {**ask, "identity": "captioner"})[0], 400)
        # One machine, one room at a time in this test.
        self.assertEqual(self.call("/api/token", {**ask, "room": "another-room"})[0], 503)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set PURPLEUME_API_SECRET", None)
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
