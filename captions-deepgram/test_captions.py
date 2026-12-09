"""Tests without keys: python -m unittest (or pytest).

Deepgram is replaced by a small WebSocket server on 127.0.0.1 that answers
like /v1/listen, and the room and its tracks by small fakes. No request
leaves this machine."""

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
from typing import List
from urllib.parse import parse_qs, urlsplit

from purpleume import AccessToken, decode_token, rtc
from websockets.asyncio.server import ServerConnection, serve

import captioner
import server
from deepgram import DeepgramConfig, parse_result

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {"PURPLEUME_API_SECRET": SECRET, "DEEPGRAM_API_KEY": "dg-test-key", "DEEPGRAM_KEYTERMS": "purpleUMe, Aiko"}


def tone(seconds: float, rate: int = 16000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def chunks(pcm: bytes, rate: int = 16000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class FakeDeepgram:
    """Answers like Deepgram's /v1/listen: an interim result for every half
    second of audio, a final one for every second and a half, and the rest
    as a final result on CloseStream."""

    def __init__(self) -> None:
        self.paths: List[str] = []
        self.auth: List[str] = []
        self.messages: List[str] = []

    async def handle(self, ws: ServerConnection) -> None:
        self.paths.append(ws.request.path)
        self.auth.append(ws.request.headers.get("authorization", ""))
        words, heard = ["hello", "there", "everyone"], 0

        async def result(final: bool) -> None:
            text = " ".join(words[: max(1, heard // 16000)])
            await ws.send(json.dumps({"type": "Results", "is_final": final,
                                      "channel": {"alternatives": [{"transcript": text.capitalize() + ("." if final else "")}]}}))

        async for m in ws:
            if isinstance(m, bytes):
                before, heard = heard, heard + len(m)
                if heard // 16000 > before // 16000:
                    await result(False)
                if heard >= 48000:
                    await result(True)
                    heard = 0
                continue
            self.messages.append(json.loads(m)["type"])
            if self.messages[-1] == "CloseStream":
                if heard:
                    await result(True)
                await ws.close()
                return


class FakeStream:
    def __init__(self, pcm, pause=0.0):
        self._chunks = [type("Chunk", (), {"data": c})() for c in chunks(pcm)]
        self.pause, self.closed = pause, False

    def __aiter__(self):
        return self

    async def __anext__(self):
        if not self._chunks:
            if self.pause:  # a muted microphone: nothing for a while, then the track ends
                loop = asyncio.get_running_loop()
                self.until = getattr(self, "until", None) or loop.time() + self.pause
                await asyncio.sleep(max(0.0, self.until - loop.time()))  # also when a wait was cut short
            raise StopAsyncIteration
        await asyncio.sleep(0)
        return self._chunks.pop(0)

    def close(self):
        self.closed = True


class FakeTrack:
    def __init__(self, pcm, pause=0.0):
        self.s = FakeStream(pcm, pause)

    def stream(self, rate):
        assert rate == 16000
        return self.s


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = captioner.Config.from_env(ENV)
        self.assertEqual((c.deepgram.model, c.deepgram.language, c.deepgram.keyterms), ("nova-3", "en", ("purpleUMe", "Aiko")))
        query = parse_qs(urlsplit(c.deepgram.listen_url()).query)
        self.assertEqual(query["keyterm"], ["purpleUMe", "Aiko"])
        self.assertEqual((query["encoding"], query["sample_rate"], query["interim_results"], query["smart_format"]),
                         (["linear16"], ["16000"], ["true"], ["true"]))
        self.assertTrue(c.deepgram.listen_url().startswith("wss://api.deepgram.com/v1/listen?"))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            captioner.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "DEEPGRAM_API_KEY"):
            captioner.Config.from_env({"PURPLEUME_API_SECRET": SECRET})
        with self.assertRaisesRegex(ValueError, "DEEPGRAM_URL"):
            captioner.Config.from_env({**ENV, "DEEPGRAM_URL": "https://api.deepgram.com/v1/listen"})

    def test_key_stays_out_of_repr(self):
        self.assertNotIn("dg-test-key", repr(DeepgramConfig.from_env(ENV)))

    def test_parse_result(self):
        self.assertEqual(parse_result('{"type":"Results","is_final":true,"channel":{"alternatives":[{"transcript":" Hi. "}]}}'), ("Hi.", True))
        self.assertIsNone(parse_result('{"type":"Metadata","request_id":"x"}'))
        self.assertIsNone(parse_result("not json"))


class SpeakerTest(unittest.TestCase):
    def caption(self, track, keep_alive=None):
        fake = FakeDeepgram()
        sent = []

        async def send(segment, text, final, speaker, language):
            sent.append((segment, text, final, speaker, language))

        async def go():
            async with serve(fake.handle, "127.0.0.1", 0) as ws_server:
                port = ws_server.sockets[0].getsockname()[1]
                config = DeepgramConfig.from_env({**ENV, "DEEPGRAM_URL": "ws://127.0.0.1:%d/v1/listen" % port})
                await captioner.Speaker("user-abc123", config, send).caption(track)

        old = captioner.KEEP_ALIVE, captioner.WAIT
        if keep_alive is not None:
            captioner.KEEP_ALIVE, captioner.WAIT = keep_alive, keep_alive / 2
        try:
            asyncio.run(asyncio.wait_for(go(), 20))
        finally:
            captioner.KEEP_ALIVE, captioner.WAIT = old
        return fake, sent

    def test_interim_and_final_lines(self):
        track = FakeTrack(tone(2.0))
        fake, sent = self.caption(track)
        self.assertTrue(track.s.closed)
        self.assertEqual(fake.auth, ["Token dg-test-key"])
        self.assertIn("keyterm=purpleUMe", fake.paths[0])
        finals = [s for s in sent if s[2]]
        self.assertEqual([(f[0], f[1]) for f in finals], [("user-abc123-0", "Hello there everyone."), ("user-abc123-1", "Hello.")])
        interims = [s for s in sent if not s[2]]
        self.assertEqual(interims[0][:3], ("user-abc123-0", "Hello", False))
        # Every interim line of a segment comes before its final line.
        for interim in interims:
            final = next(f for f in finals if f[0] == interim[0])
            self.assertLess(sent.index(interim), sent.index(final))
        self.assertEqual({(s[3], s[4]) for s in sent}, {("user-abc123", "en")})
        self.assertEqual(fake.messages, ["CloseStream"])

    def test_keep_alive_while_muted(self):
        fake, _ = self.caption(FakeTrack(tone(0.2), pause=0.5), keep_alive=0.1)
        self.assertIn("KeepAlive", fake.messages)
        self.assertEqual(fake.messages[-1], "CloseStream")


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

    def test_multi_has_no_language_tag(self):
        room = FakeRoom()
        asyncio.run(captioner.send_line(room, "s-0", "hola", False, "user-abc123", "multi"))  # type: ignore[arg-type]
        self.assertNotIn("language", room.sent[0][1])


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
            raise server.Refused(503, "Captions are on in as many rooms as this server allows.")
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
        status, again = self.call("/api/token", {**ask, "identity": body["identity"]})
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["sub"], body["identity"])
        self.assertEqual(self.call("/api/token", {**ask, "identity": "captioner"})[0], 400)
        self.assertEqual(self.call("/api/token", {**ask, "room": "another-room"})[0], 503)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set DEEPGRAM_API_KEY", None)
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
