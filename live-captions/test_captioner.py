"""Tests without network or keys: pytest (or python -m unittest).

The speech-to-text server is replaced by httpx.MockTransport, the room by
small fakes, and webhooks are signed here with a made-up secret."""

from __future__ import annotations

import array
import asyncio
import json
import math
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import httpx
from purpleume import decode_token, sign_webhook, rtc

import captioner
import server
from speech import Speech, SpeechConfig, language_code

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
WEBHOOK_SECRET = "whsec_" + "b" * 32
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "https://stt.example.com/v1/",
    "OPENAI_API_KEY": "stt-key",
    "OPENAI_STT_MODEL": "whisper-1",
}


def tone(seconds: float, rate: int = captioner.RATE, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = captioner.RATE) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = captioner.RATE):
    size = int(rate * captioner.CHUNK) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = captioner.Config.from_env(ENV)
        self.assertEqual((c.speech.base_url, c.speech.model, c.speech.language), ("https://stt.example.com/v1", "whisper-1", None))
        self.assertEqual((c.level, c.max_resolution), (500, "720p"))
        self.assertNotIn("stt-key", repr(c))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            captioner.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "not a complete"):
            captioner.Config.from_env({**ENV, "PURPLEUME_API_SECRET": "pum_sk_short"})
        with self.assertRaisesRegex(ValueError, "OPENAI_STT_MODEL"):
            captioner.Config.from_env({**ENV, "OPENAI_STT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "CAPTION_VAD_LEVEL"):
            captioner.Config.from_env({**ENV, "CAPTION_VAD_LEVEL": "0"})
        with self.assertRaisesRegex(ValueError, "MAX_RESOLUTION"):
            captioner.Config.from_env({**ENV, "MAX_RESOLUTION": "4k"})

    def test_language_code(self):
        self.assertEqual([language_code(x) for x in ("japanese", "English", "en", "zh-CN", "", None)], ["ja", "en", "en", "zh", None, None])


class TokenTest(unittest.TestCase):
    def test_captioner_token(self):
        claims = decode_token(captioner.mint_token(captioner.AccessToken(SECRET), "standup", "audio")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("standup", "captions", "audio"))
        self.assertEqual(claims["grants"]["publish"], False)
        self.assertEqual((claims["grants"]["subscribe"], claims["grants"]["message"]), (True, True))


class PhrasesTest(unittest.TestCase):
    def test_partials_then_final(self):
        p = captioner.Phrases(500)
        events = [e for e in (p.feed(c) for c in chunks(silence(0.5) + tone(2.5) + silence(1))) if e is not None]
        kinds = [k for k, _ in events]
        self.assertEqual(kinds[-1], "final")
        self.assertGreaterEqual(kinds.count("partial"), 2)
        self.assertGreater(len(events[-1][1]) / 2 / captioner.RATE, 2.5)

    def test_a_click_is_dropped(self):
        p = captioner.Phrases(500)
        events = [e for e in (p.feed(c) for c in chunks(tone(0.08) + silence(1))) if e is not None]
        self.assertEqual(events, [("final", b"")])


def stt_server(texts, seen):
    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path != "/v1/audio/transcriptions":
            return httpx.Response(404)
        return httpx.Response(200, json={"text": " " + next(texts) + " ", "language": "english"})
    return httpx.MockTransport(answer)


class SpeechTest(unittest.TestCase):
    def test_request(self):
        seen = []

        async def go():
            s = Speech(SpeechConfig.from_env({**ENV, "CAPTION_LANGUAGE": "en"}), transport=stt_server(iter(["Hello"]), seen))
            try:
                return await s.transcribe(tone(0.5), captioner.RATE)
            finally:
                await s.close()

        self.assertEqual(asyncio.run(go()), ("Hello", "en"))
        body = seen[0].content
        self.assertIn(b'name="model"\r\n\r\nwhisper-1', body)
        self.assertIn(b'name="response_format"\r\n\r\nverbose_json', body)
        self.assertIn(b'name="language"\r\n\r\nen', body)
        self.assertIn(b"RIFF", body)  # the phrase goes as a WAV file
        self.assertEqual(seen[0].headers["authorization"], "Bearer stt-key")

    def test_error(self):
        async def go():
            s = Speech(SpeechConfig.from_env(ENV), transport=httpx.MockTransport(lambda r: httpx.Response(401, text="bad key")))
            try:
                await s.transcribe(tone(0.5), captioner.RATE)
            finally:
                await s.close()

        with self.assertRaisesRegex(RuntimeError, "401"):
            asyncio.run(go())


class SpeakerTest(unittest.TestCase):
    """Two phrases of one speaker through a made-up speech server."""

    def test_partial_and_final_lines(self):
        texts = iter(["Good", "Good morning", "Good morning everyone", "Let's", "Let's start", "Let's start now", "x", "y"])
        sent = []

        async def send(segment, text, final, speaker, language):
            sent.append((segment, text, final, speaker, language))

        async def go():
            speech = Speech(SpeechConfig.from_env(ENV), transport=stt_server(texts, []))
            s = captioner.Speaker("alice", speech, send, 500)
            for pcm in chunks(tone(2.2) + silence(1) + tone(1.5) + silence(1)):
                s.feed(pcm)
                await asyncio.sleep(0)  # lets the requests run, as the stream would
            s._finals.put_nowait(None)
            await s._final_lines()
            await speech.close()

        asyncio.run(go())
        finals = [x for x in sent if x[2]]
        self.assertEqual([x[0] for x in finals], ["alice-0", "alice-1"])
        self.assertTrue(all(x[3] == "alice" and x[4] == "en" for x in sent))
        partials = [x for x in sent if not x[2]]
        self.assertTrue(partials and partials[0][0] == "alice-0")
        # No partial line of a phrase arrives after its final line.
        for i, (segment, _, final, _, _) in enumerate(sent):
            if final:
                self.assertFalse(any(x[0] == segment and not x[2] for x in sent[i + 1:]))


class FakeRoom:
    def __init__(self, failures=0):
        self.failures, self.sent = failures, []

    async def send_message(self, payload, *, topic=None, to=None):
        if self.failures:
            self.failures -= 1
            raise rtc.RTCError("not_connected", "the message connection is opening")
        self.sent.append((topic, json.loads(payload)))
        return rtc.SentMessage(recipients=1)


class SendLineTest(unittest.TestCase):
    def test_tried_again_while_messages_open(self):
        room = FakeRoom(failures=2)
        asyncio.run(captioner.send_line(room, "bob-0", "Hi", True, "bob", "en"))  # type: ignore[arg-type]
        self.assertEqual(room.sent, [("transcript", {"segment": "bob-0", "text": "Hi", "final": True, "speaker": "bob", "language": "en"})])


class FakeCaptioners:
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


def event(type_, room, event_id="evt_1"):
    return json.dumps({"id": event_id, "type": type_, "created": int(time.time()), "region": "global",
                       "project": "prj_1", "apiVersion": "2026-11-01", "data": {"room": {"name": room, "sid": "RM_1"}}}).encode()


class WebhookTest(unittest.TestCase):
    def setUp(self):
        self.captioners = FakeCaptioners()
        self.hooks = server.Webhooks(WEBHOOK_SECRET, "class-", self.captioners)  # type: ignore[arg-type]

    def deliver(self, body, secret=WEBHOOK_SECRET):
        return self.hooks.handle(body, {"Purpleume-Signature": sign_webhook(body, secret)})

    def test_started_and_finished(self):
        self.deliver(event("room.started", "class-7a"))
        self.deliver(event("room.started", "class-7a"))  # a redelivery
        self.deliver(event("room.started", "lobby", "evt_2"))  # not a captioned room
        self.deliver(event("room.finished", "class-7a", "evt_3"))
        self.assertEqual((self.captioners.started, self.captioners.stopped), (["class-7a"], ["class-7a"]))

    def test_bad_signature(self):
        with self.assertRaises(server.Refused) as e:
            self.deliver(event("room.started", "class-7a"), secret="whsec_" + "c" * 32)
        self.assertEqual(e.exception.status, 400)
        self.assertEqual(self.captioners.started, [])


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.captioners = FakeCaptioners()
        hooks = server.Webhooks(WEBHOOK_SECRET, "", self.captioners)  # type: ignore[arg-type]
        handler = server.make_handler(PASSCODE, None, self.captioners, hooks)  # type: ignore[arg-type]
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def call(self, path, body=None, headers=None):
        data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        req = urllib.request.Request(self.base + path, data=data, headers=headers or {})
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read())

    def test_health(self):
        self.assertEqual(self.call("/healthz")[0], 200)

    def test_start_and_stop(self):
        auth = {"authorization": "Bearer " + PASSCODE}
        self.assertEqual(self.call("/api/captions", {"room": "standup"})[0], 401)
        self.assertEqual(self.call("/api/captions", {"room": "standup"}, {"authorization": "Bearer nope"})[0], 401)
        self.assertEqual(self.call("/api/captions", {"room": "no spaces"}, auth)[0], 400)
        status, body = self.call("/api/captions", {"room": "standup"}, auth)
        self.assertEqual((status, body["identity"]), (202, "captions"))
        self.assertEqual(self.call("/api/captions", headers=auth), (200, {"rooms": ["standup"]}))
        self.assertEqual(self.call("/api/captions/stop", {"room": "standup"}, auth)[0], 200)
        self.assertEqual(self.captioners.stopped, ["standup"])

    def test_webhook_route(self):
        body = event("room.started", "standup")
        status, _ = self.call("/webhooks/purpleume", body, {"Purpleume-Signature": sign_webhook(body, WEBHOOK_SECRET)})
        self.assertEqual((status, self.captioners.started), (200, ["standup"]))
        self.assertEqual(self.call("/webhooks/purpleume", body, {"Purpleume-Signature": "t=1,v1=00"})[0], 400)

    def test_short_passcode(self):
        handler = server.make_handler("short", None, self.captioners, server.Webhooks("", "", None))  # type: ignore[arg-type]
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            req = urllib.request.Request("http://127.0.0.1:%d/api/captions" % httpd.server_address[1],
                                         headers={"authorization": "Bearer short"})
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(req)
            e.exception.close()
            self.assertEqual(e.exception.code, 503)
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
