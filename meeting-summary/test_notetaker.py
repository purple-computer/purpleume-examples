"""Tests without network or keys: pytest (or python -m unittest).

The speech-to-text server and the chat model are replaced by
httpx.MockTransport, and the room by a small fake."""

from __future__ import annotations

import array
import asyncio
import json
import math
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
from purpleume import decode_token, rtc

import notetaker
import server
from ai import AI, AIConfig

SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "https://ai.example.com/v1",
    "OPENAI_API_KEY": "ai-key",
    "OPENAI_STT_MODEL": "whisper-1",
    "OPENAI_CHAT_MODEL": "gpt-4o-mini",
}


def tone(seconds: float, rate: int = notetaker.RATE, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = notetaker.RATE) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = notetaker.RATE):
    size = int(rate * notetaker.CHUNK) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


def ai_server(seen, minutes="## Summary\n\nWe agreed to ship on Friday. [00:03]"):
    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": " Let's ship on Friday. "})
        if request.url.path == "/v1/chat/completions":
            return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": minutes}}]})
        return httpx.Response(404)
    return httpx.MockTransport(answer)


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = notetaker.Config.from_env(ENV)
        self.assertEqual((c.ai.base_url, c.ai.stt_model, c.ai.chat_model, c.notes_dir), ("https://ai.example.com/v1", "whisper-1", "gpt-4o-mini", "notes"))
        self.assertEqual(c.prompt, notetaker.PROMPT)
        self.assertNotIn("ai-key", repr(c))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            notetaker.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            notetaker.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_BASE_URL"):
            notetaker.Config.from_env({**ENV, "OPENAI_BASE_URL": "ai.example.com"})
        with self.assertRaisesRegex(ValueError, "NOTES_VAD_LEVEL"):
            notetaker.Config.from_env({**ENV, "NOTES_VAD_LEVEL": "loud"})


class TokenTest(unittest.TestCase):
    def test_note_taker_token(self):
        claims = decode_token(notetaker.mint_token(notetaker.AccessToken(SECRET), "weekly", "720p")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"]), ("weekly", "notes", "Notes"))
        self.assertEqual((claims["grants"]["publish"], claims["grants"]["subscribe"], claims["grants"]["message"]), (False, True, True))


class TranscriptTest(unittest.TestCase):
    def test_order_and_times(self):
        lines = [notetaker.Line(65.2, "Bob", "Agreed."), notetaker.Line(3.9, "Alice", "Let's ship on Friday.")]
        self.assertEqual(notetaker.transcript_text(lines), "[00:03] Alice: Let's ship on Friday.\n[01:05] Bob: Agreed.\n")
        self.assertEqual(notetaker.mmss(3725), "1:02:05")

    def test_parts_keep_whole_lines(self):
        text = "".join("[00:%02d] A: %s\n" % (i, "x" * 30) for i in range(10))
        pieces = notetaker.parts(text, 100)
        self.assertEqual("".join(pieces), text)
        self.assertTrue(all(len(p) <= 100 for p in pieces))

    def test_utterances(self):
        u = notetaker.Utterances(500)
        out = [x for x in (u.feed(c) for c in chunks(silence(0.5) + tone(1.5) + silence(1.2) + tone(0.06) + silence(1.2))) if x is not None]
        self.assertEqual(len(out), 2)
        self.assertGreater(len(out[0]) / 2 / notetaker.RATE, 1.5)
        self.assertEqual(out[1], b"")  # a click is not speech


class MinutesTest(unittest.TestCase):
    def test_one_request(self):
        seen = []

        async def go():
            ai = AI(AIConfig.from_env(ENV), transport=ai_server(seen))
            try:
                return await notetaker.write_minutes(ai, "[00:03] Alice: Let's ship on Friday.\n")
            finally:
                await ai.close()

        self.assertIn("Friday", asyncio.run(go()))
        body = json.loads(seen[0].content)
        self.assertEqual(body["model"], "gpt-4o-mini")
        self.assertEqual(body["messages"][0], {"role": "system", "content": notetaker.PROMPT})
        self.assertIn("[00:03] Alice", body["messages"][1]["content"])
        self.assertEqual(seen[0].headers["authorization"], "Bearer ai-key")

    def test_long_meeting_in_parts(self):
        seen = []
        transcript = "".join("[%s] Alice: %s\n" % (notetaker.mmss(i * 10), "word " * 100) for i in range(150))

        async def go():
            ai = AI(AIConfig.from_env(ENV), transport=ai_server(seen))
            try:
                return await notetaker.write_minutes(ai, transcript)
            finally:
                await ai.close()

        asyncio.run(go())
        prompts = [json.loads(r.content)["messages"][0]["content"] for r in seen]
        self.assertGreaterEqual(prompts.count(notetaker.PART_PROMPT), 2)
        self.assertEqual(prompts[-1], notetaker.PROMPT)  # the minutes are written from the notes of the parts

    def test_error(self):
        async def go():
            ai = AI(AIConfig.from_env(ENV), transport=httpx.MockTransport(lambda r: httpx.Response(429, text="slow down")))
            try:
                await ai.chat("x", "y")
            finally:
                await ai.close()

        with self.assertRaisesRegex(RuntimeError, "429"):
            asyncio.run(go())


class FakeRoom:
    def __init__(self, failures=0):
        self.failures, self.sent = failures, []
        self.state = "connected"
        self.participants = ["somebody"]

    async def send_message(self, payload, *, topic=None, to=None):
        if self.failures:
            self.failures -= 1
            raise rtc.RTCError("not_connected", "opening")
        self.sent.append((topic, json.loads(payload)))
        return rtc.SentMessage(recipients=1)


class FakeParticipant:
    identity, name = "alice", "Alice"


class FakeTrack:
    """Gives the PCM in 20 ms chunks, then ends like an unpublished track."""

    participant = FakeParticipant()

    def __init__(self, pcm):
        self.pcm = pcm

    def stream(self, rate):
        pcm = self.pcm

        class Chunk:
            def __init__(self, data):
                self.data = data

        class Stream:
            def __init__(self):
                self.items = iter(chunks(pcm))

            def __aiter__(self):
                return self

            async def __anext__(self):
                await asyncio.sleep(0)
                try:
                    return Chunk(next(self.items))
                except StopIteration:
                    raise StopAsyncIteration from None

            def close(self):
                pass

        return Stream()


class NoteTakerTest(unittest.TestCase):
    def test_from_speech_to_minutes(self):
        seen = []
        with tempfile.TemporaryDirectory() as d:
            config = notetaker.Config.from_env({**ENV, "NOTES_DIR": d})
            room = FakeRoom(failures=1)

            async def go():
                ai = AI(config.ai, transport=ai_server(seen))
                meeting = notetaker.Meeting("weekly", Path(d) / "weekly-1")
                taker = notetaker.NoteTaker(room, meeting, ai, config)  # type: ignore[arg-type]
                await taker.listen(FakeTrack(silence(0.3) + tone(1.2) + silence(1) + tone(1.0) + silence(1)))  # type: ignore[arg-type]
                folder = await taker.finish()
                await ai.close()
                return folder

            folder = asyncio.run(go())
            transcript = (folder / "transcript.txt").read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(transcript), 2)
            self.assertTrue(all(l.endswith("Alice: Let's ship on Friday.") for l in transcript))
            self.assertIn("Friday", (folder / "minutes.md").read_text(encoding="utf-8"))
            self.assertEqual(json.loads((folder / "meeting.json").read_text())["status"], "done")
        captions = [b for t, b in room.sent if t == "transcript"]
        self.assertEqual([c["speaker"] for c in captions], ["alice", "alice"])
        minutes = [b for t, b in room.sent if t == "minutes"]
        self.assertEqual(minutes[0]["meeting"], "weekly-1")
        self.assertIn("Friday", minutes[0]["minutes"])
        paths = [r.url.path for r in seen]
        self.assertEqual(paths.count("/v1/audio/transcriptions"), 2)
        self.assertEqual(paths.count("/v1/chat/completions"), 1)

    def test_nothing_said(self):
        with tempfile.TemporaryDirectory() as d:
            config = notetaker.Config.from_env({**ENV, "NOTES_DIR": d})

            async def go():
                ai = AI(config.ai, transport=ai_server([]))
                taker = notetaker.NoteTaker(FakeRoom(), notetaker.Meeting("weekly", Path(d) / "weekly-2"), ai, config)  # type: ignore[arg-type]
                folder = await taker.finish()
                await ai.close()
                return folder

            folder = asyncio.run(go())
            self.assertEqual(json.loads((folder / "meeting.json").read_text())["status"], "empty")
            self.assertFalse((folder / "minutes.md").exists())

    def test_minutes_fit_in_a_message(self):
        self.assertEqual(len(notetaker.clip_utf8("議事録" * 2000, 4000).encode()), 3999)


class FakeTakers:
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
        self.dir = tempfile.TemporaryDirectory()
        folder = Path(self.dir.name) / "weekly-20261209-100000"
        folder.mkdir()
        (folder / "minutes.md").write_bytes(b"## Summary\n")
        (folder / "meeting.json").write_text(json.dumps({"room": "weekly", "status": "done"}), encoding="utf-8")
        (Path(self.dir.name) / "minutes.md").write_text("outside", encoding="utf-8")
        self.takers = FakeTakers()
        handler = server.make_handler(PASSCODE, self.dir.name, None, self.takers)  # type: ignore[arg-type]
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.dir.cleanup()

    def call(self, path, body=None, auth=True):
        headers = {"authorization": "Bearer " + PASSCODE} if auth else {}
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, headers=headers)
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read()

    def test_health(self):
        self.assertEqual(self.call("/healthz", auth=False)[0], 200)

    def test_start_stop_and_read(self):
        self.assertEqual(self.call("/api/notes", {"room": "weekly"}, auth=False)[0], 401)
        self.assertEqual(self.call("/api/notes", {"room": "../x"})[0], 400)
        self.assertEqual(self.call("/api/notes", {"room": "weekly"})[0], 202)
        self.assertEqual(self.call("/api/notes/stop", {"room": "weekly"})[0], 200)
        self.assertEqual((self.takers.started, self.takers.stopped), (["weekly"], ["weekly"]))
        status, body = self.call("/api/notes")
        listed = json.loads(body)
        self.assertEqual((status, listed["running"], listed["meetings"][0]["id"]), (200, ["weekly"], "weekly-20261209-100000"))
        self.assertEqual(self.call("/api/notes/weekly-20261209-100000/minutes.md"), (200, b"## Summary\n"))
        self.assertEqual(self.call("/api/notes/weekly-20261209-100000/minutes.md", auth=False)[0], 401)
        self.assertEqual(self.call("/api/notes/../minutes.md")[0], 404)
        self.assertEqual(self.call("/api/notes/weekly-20261209-100000/transcript.txt")[0], 404)


if __name__ == "__main__":
    unittest.main()
