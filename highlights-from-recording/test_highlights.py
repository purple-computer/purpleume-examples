"""Tests without network or keys: pytest (or python -m unittest).

The speech-to-text server, the chat model and the REST API are replaced by
httpx.MockTransport, and the room's tracks by small fakes."""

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
import wave
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
from purpleume import decode_token

import clips
import highlights
import server
from ai import AI, AIConfig, Segment

RATE = clips.RATE
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "https://ai.example.com/v1",
    "OPENAI_API_KEY": "ai-key",
    "OPENAI_STT_MODEL": "whisper-1",
    "OPENAI_CHAT_MODEL": "gpt-4o-mini",
}


def tone(seconds: float, level: int = 8000) -> bytes:
    n = int(seconds * RATE)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / RATE)) for i in range(n))).tobytes()


def silence(seconds: float) -> bytes:
    return bytes(int(seconds * RATE) * 2)


def write_wav(path: Path, pcm: bytes) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm)


def ai_server(seen, picks=None):
    """Speech: one segment per request, at 1 to 3 seconds of the piece sent.
    Chat: the picks given, or lines 1 and 2."""
    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            n = len([r for r in seen if r.url.path == request.url.path])
            return httpx.Response(200, json={"text": "x", "segments": [{"start": 1.0, "end": 3.0, "text": " We decided %d. " % n}]})
        if request.url.path == "/v1/chat/completions":
            body = picks if picks is not None else {"highlights": [{"line": 2, "title": "The big decision!", "reason": "It was decided."},
                                                                   {"line": 1, "title": "Opening", "reason": "Sets the tone."}]}
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(body)}}]})
        return httpx.Response(404)
    return httpx.MockTransport(answer)


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = highlights.Config.from_env(ENV)
        self.assertEqual((c.out_dir, c.count, c.before, c.after, c.max_resolution), ("highlights", 3, 5.0, 5.0, "720p"))
        self.assertNotIn("ai-key", repr(c))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            highlights.Config.from_env({k: v for k, v in ENV.items() if k != "PURPLEUME_API_SECRET"})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            highlights.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "HIGHLIGHTS_COUNT"):
            highlights.Config.from_env({**ENV, "HIGHLIGHTS_COUNT": "50"})
        # A recording you have needs no purpleUMe secret.
        highlights.Config.from_env({k: v for k, v in ENV.items() if k != "PURPLEUME_API_SECRET"}, need_secret=False)


class TokenTest(unittest.TestCase):
    def test_recorder_token(self):
        claims = decode_token(highlights.mint_token(highlights.AccessToken(SECRET), "show", "720p")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"]), ("show", "highlights", "Recorder"))
        self.assertEqual(claims["grants"], {"publish": False, "subscribe": True, "sources": [], "message": False})


class TrackWriterTest(unittest.TestCase):
    def test_on_the_timeline(self):
        with tempfile.TemporaryDirectory() as d:
            w = highlights.TrackWriter(Path(d) / "a.wav", started=100.0)
            chunk = tone(0.02)
            w.write(chunk, 101.02)  # the first word, a second after the recording started
            for i in range(1, 50):
                w.write(chunk, 101.02 + i * 0.02)
            w.write(chunk, 105.02)  # after three seconds muted
            w.close()
            pcm = clips.read(Path(d) / "a.wav", 0, 10)
        self.assertAlmostEqual(len(pcm) / 2 / RATE, 5.02, places=2)
        self.assertLess(clips.rms(pcm[: int(0.9 * RATE) * 2]), 1)  # silence before the first word
        self.assertGreater(clips.rms(pcm[int(1.1 * RATE) * 2 : int(1.9 * RATE) * 2]), 1000)
        self.assertLess(clips.rms(pcm[int(2.5 * RATE) * 2 : int(4.5 * RATE) * 2]), 1)  # the muted time


class FakeParticipant:
    identity, name = "alice", "Alice"


class FakeTrack:
    participant = FakeParticipant()

    def __init__(self, pcm):
        self.pcm = pcm

    def stream(self, rate):
        size = int(rate * 0.02) * 2
        items = iter([self.pcm[i : i + size] for i in range(0, len(self.pcm), size)])

        class Chunk:
            def __init__(self, data):
                self.data = data

        class Stream:
            def __aiter__(self):
                return self

            async def __anext__(self):
                await asyncio.sleep(0)
                try:
                    return Chunk(next(items))
                except StopIteration:
                    raise StopAsyncIteration from None

            def close(self):
                pass

        return Stream()


class RecorderTest(unittest.TestCase):
    def test_one_file_per_speaker(self):
        with tempfile.TemporaryDirectory() as d:
            async def go():
                r = highlights.Recorder(Path(d))
                await r.record(FakeTrack(tone(0.5)))  # type: ignore[arg-type]
                await r.record(FakeTrack(tone(0.5)))  # type: ignore[arg-type]  # a rejoin: the same file
                await r.close()
                return r

            r = asyncio.run(go())
            self.assertEqual([t.file for t in r.tracks], ["01-alice.wav"])
            manifest = json.loads((Path(d) / "manifest.json").read_text())
            self.assertEqual(manifest["tracks"], [{"identity": "alice", "name": "Alice", "file": "01-alice.wav"}])
            self.assertGreaterEqual(clips.seconds_of(Path(d) / "01-alice.wav"), 1.0)


class PicksTest(unittest.TestCase):
    def test_checked(self):
        answer = json.dumps({"highlights": [{"line": 3, "title": "A", "reason": "r"}, {"line": 3, "title": "again"},
                                            {"line": 9}, {"line": "1"}, {"line": 1}, {"line": 2, "title": "c"}]})
        picks = clips.parse_picks(answer, 4, 2)
        self.assertEqual([(p.line, p.title) for p in picks], [(2, "A"), (0, "Highlight 1")])

    def test_code_block_and_errors(self):
        self.assertEqual(clips.parse_picks('```json\n{"highlights": []}\n```', 3, 3), [])
        with self.assertRaisesRegex(ValueError, "JSON"):
            clips.parse_picks("Line 2, I think.", 3, 3)

    def test_mix_stays_within_16_bits(self):
        with tempfile.TemporaryDirectory() as d:
            write_wav(Path(d) / "a.wav", tone(1, 30000))
            write_wav(Path(d) / "b.wav", tone(0.5, 30000))
            tracks = [clips.Track("a", "A", "a.wav"), clips.Track("b", "B", "b.wav")]
            pcm = array.array("h", clips.mix(Path(d), tracks, 0.25, 0.75))
        self.assertEqual(len(pcm), RATE // 2)
        self.assertEqual(max(pcm), 32767)


class FindHighlightsTest(unittest.TestCase):
    def test_from_tracks_to_clips(self):
        seen = []
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            write_wav(folder / "01-alice.wav", silence(1) + tone(2) + silence(7))
            write_wav(folder / "02-bob.wav", silence(5) + tone(2) + silence(1))
            tracks = [clips.Track("alice", "Alice", "01-alice.wav"), clips.Track("bob", "Bob", "02-bob.wav")]

            async def go():
                ai = AI(AIConfig.from_env(ENV), transport=ai_server(seen))
                try:
                    return await clips.find_highlights(ai, folder, tracks, count=2, before=1, after=1)
                finally:
                    await ai.close()

            result = asyncio.run(go())
            self.assertEqual(result["lines"], 2)
            first = result["clips"][0]
            self.assertEqual((first["file"], first["speaker"], first["start"], first["end"]), ("clips/01-the-big-decision.wav", "Bob", 0.0, 4.0))
            self.assertEqual(result["clips"][1]["file"], "clips/02-opening.wav")
            self.assertAlmostEqual(clips.seconds_of(folder / "clips" / "01-the-big-decision.wav"), 4.0, places=2)
            transcript = (folder / "transcript.txt").read_text(encoding="utf-8")
            self.assertEqual(transcript.splitlines(), ["[00:01] Alice: We decided 1.", "[00:01] Bob: We decided 2."])
            self.assertEqual(json.loads((folder / "highlights.json").read_text(encoding="utf-8")), result)
        stt = [r for r in seen if r.url.path == "/v1/audio/transcriptions"]
        self.assertIn(b'name="response_format"\r\n\r\nverbose_json', stt[0].content)
        self.assertIn(b"timestamp_granularities[]", stt[0].content)
        chat = json.loads([r for r in seen if r.url.path == "/v1/chat/completions"][0].content)
        self.assertEqual(chat["response_format"], {"type": "json_object"})
        self.assertIn("#2 [00:01] Bob: We decided 2.", chat["messages"][1]["content"])

    def test_long_tracks_go_in_pieces(self):
        seen = []
        old = clips.PIECE
        clips.PIECE = 4
        try:
            with tempfile.TemporaryDirectory() as d:
                write_wav(Path(d) / "a.wav", tone(2) + silence(6) + tone(2))  # the middle piece is quiet

                async def go():
                    ai = AI(AIConfig.from_env(ENV), transport=ai_server(seen, picks={"highlights": []}))
                    try:
                        return await clips.transcribe(ai, Path(d), [clips.Track("a", "A", "a.wav")])
                    finally:
                        await ai.close()

                lines = asyncio.run(go())
        finally:
            clips.PIECE = old
        self.assertEqual([l.start for l in lines], [1.0, 9.0])  # times of the third piece start at 8 seconds
        self.assertEqual(len(seen), 2)


class MessageTest(unittest.TestCase):
    def test_list_fits(self):
        result = {"clips": [{"file": "clips/%02d.wav" % i, "title": "見どころ" * 20, "start": 0, "end": 1, "speaker": "A",
                             "reason": "x" * 300, "line": "y" * 300} for i in range(40)]}
        payload = highlights.list_message(Path("show-1"), result)
        self.assertLessEqual(len(payload.encode()), highlights.MAX_MESSAGE)
        body = json.loads(payload)
        self.assertEqual(body["recording"], "show-1")
        self.assertNotIn("reason", body["clips"][0])

    def test_sent_with_the_rest_api(self):
        seen = []

        def api(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            if request.url.path == "/v1/rooms/gone/messages":
                return httpx.Response(404, json={"error": {"code": "not_found", "message": "no such room"}})
            return httpx.Response(204)

        async def go():
            async with httpx.AsyncClient(transport=httpx.MockTransport(api)) as http:
                config = highlights.Config.from_env(ENV)
                await highlights.tell_the_room(config, "show", '{"clips": []}', http_client=http)
                await highlights.tell_the_room(config, "gone", '{"clips": []}', http_client=http)  # ended: no error

        asyncio.run(go())
        self.assertEqual(seen[0].url.path, "/v1/rooms/show/messages")
        self.assertEqual(json.loads(seen[0].content), {"payload": '{"clips": []}', "topic": "highlights"})
        self.assertTrue(seen[0].headers["authorization"].startswith("Bearer "))


class FileTest(unittest.TestCase):
    def test_a_recording_you_have(self):
        seen = []
        with tempfile.TemporaryDirectory() as d:
            source = Path(d) / "talk.wav"
            with wave.open(str(source), "wb") as w:  # 48 kHz: decoded to 16 kHz first
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(48000)
                w.writeframes(array.array("h", (int(8000 * math.sin(2 * math.pi * 220 * i / 48000)) for i in range(48000 * 4))).tobytes())
            config = highlights.Config.from_env({**ENV, "HIGHLIGHTS_DIR": str(Path(d) / "out")})

            async def go():
                return await highlights.run_file(str(source), config, AI(config.ai, transport=ai_server(seen, {"highlights": [{"line": 1, "title": "All"}]})))

            folder = asyncio.run(go())
            self.assertAlmostEqual(clips.seconds_of(folder / "01-recording.wav"), 4.0, places=1)
            self.assertEqual(json.loads((folder / "status.json").read_text())["status"], "done")
            self.assertTrue((folder / "clips" / "01-all.wav").is_file())


class FakeRecorders:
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
        folder = Path(self.dir.name) / "show-20261209-100000"
        (folder / "clips").mkdir(parents=True)
        (folder / "clips" / "01-opening.wav").write_bytes(b"RIFF....WAVE")
        (folder / "status.json").write_text(json.dumps({"room": "show", "status": "done"}), encoding="utf-8")
        self.recorders = FakeRecorders()
        handler = server.make_handler(PASSCODE, self.dir.name, None, self.recorders)  # type: ignore[arg-type]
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
                return res.status, res.read(), res.headers.get("content-type")
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read(), None

    def test_health(self):
        self.assertEqual(self.call("/healthz", auth=False)[0], 200)

    def test_start_stop_and_download(self):
        self.assertEqual(self.call("/api/recordings", {"room": "show"}, auth=False)[0], 401)
        self.assertEqual(self.call("/api/recordings", {"room": "a/b"})[0], 400)
        self.assertEqual(self.call("/api/recordings", {"room": "show"})[0], 202)
        self.assertEqual(self.call("/api/recordings/stop", {"room": "show"})[0], 200)
        self.assertEqual((self.recorders.started, self.recorders.stopped), (["show"], ["show"]))
        status, body, _ = self.call("/api/recordings")
        self.assertEqual((status, json.loads(body)["recordings"][0]["id"]), (200, "show-20261209-100000"))
        self.assertEqual(self.call("/api/recordings/show-20261209-100000/clips/01-opening.wav"), (200, b"RIFF....WAVE", "audio/wav"))
        self.assertEqual(self.call("/api/recordings/show-20261209-100000/clips/01-opening.wav", auth=False)[0], 401)
        self.assertEqual(self.call("/api/recordings/show-20261209-100000/status.json")[0], 404)
        self.assertEqual(self.call("/api/recordings/../clips/01-opening.wav")[0], 404)


if __name__ == "__main__":
    unittest.main()
