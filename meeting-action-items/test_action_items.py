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

import action_items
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
ANSWER = {"items": [
    {"task": "Send the budget to finance", "owner": "Alice", "due": "Friday", "quote": "[00:01] I'll send the budget by Friday."},
    {"task": "Book the venue", "owner": "Mallory", "due": None, "quote": "[00:04] somebody books the venue"},
    {"task": "", "owner": "Alice"},
    "not an item",
]}


def tone(seconds: float, rate: int = action_items.RATE, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = action_items.RATE) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = action_items.RATE):
    size = int(rate * action_items.CHUNK) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


def ai_server(seen, answer=json.dumps(ANSWER)):
    def reply(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/v1/audio/transcriptions":
            return httpx.Response(200, json={"text": "I'll send the budget by Friday."})
        if request.url.path == "/v1/chat/completions":
            return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": answer}}]})
        return httpx.Response(404)
    return httpx.MockTransport(reply)


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = action_items.Config.from_env(ENV)
        self.assertEqual((c.every, c.out_dir, c.ai.json_object), (120.0, "action-items", True))
        self.assertFalse(action_items.Config.from_env({**ENV, "ACTION_ITEMS_JSON_MODE": "false"}).ai.json_object)
        self.assertNotIn("ai-key", repr(c))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            action_items.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_STT_MODEL"):
            action_items.Config.from_env({**ENV, "OPENAI_STT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "10 seconds"):
            action_items.Config.from_env({**ENV, "ACTION_ITEMS_EVERY": "5"})
        with self.assertRaisesRegex(ValueError, "MAX_RESOLUTION"):
            action_items.Config.from_env({**ENV, "MAX_RESOLUTION": "8k"})


class TokenTest(unittest.TestCase):
    def test_listener_token(self):
        claims = decode_token(action_items.mint_token(action_items.AccessToken(SECRET), "weekly", "audio")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("weekly", "action-items", "audio"))
        self.assertEqual((claims["grants"]["publish"], claims["grants"]["subscribe"], claims["grants"]["message"]), (False, True, True))


class ParseTest(unittest.TestCase):
    def test_items_are_checked(self):
        items = action_items.parse_items(json.dumps(ANSWER), {"Alice", "Bob"})
        self.assertEqual(items, [
            {"task": "Send the budget to finance", "owner": "Alice", "due": "Friday", "quote": "[00:01] I'll send the budget by Friday."},
            {"task": "Book the venue", "owner": None, "due": None, "quote": "[00:04] somebody books the venue"},  # Mallory did not speak
        ])

    def test_code_block_and_errors(self):
        self.assertEqual(action_items.parse_items('```json\n{"items": []}\n```', set()), [])
        self.assertEqual(action_items.parse_items('{"tasks": [1]}', set()), [])
        with self.assertRaisesRegex(ValueError, "JSON"):
            action_items.parse_items("Here are the items: ...", set())

    def test_fits_in_one_message(self):
        items = [{"task": "タスク" * 90, "owner": None, "due": None, "quote": None} for _ in range(30)]
        payload = json.loads(action_items.fit_message(items, True))
        self.assertLessEqual(len(action_items.fit_message(items, True).encode()), action_items.MAX_MESSAGE)
        self.assertEqual(len(payload["items"]) + payload["more"], 30)
        self.assertTrue(payload["final"])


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
    participant = FakeParticipant()

    def __init__(self, pcm):
        self.pcm = pcm

    def stream(self, rate):
        items = iter(chunks(self.pcm))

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


class ListenerTest(unittest.TestCase):
    def test_running_and_final_lists(self):
        seen = []
        with tempfile.TemporaryDirectory() as d:
            config = action_items.Config.from_env(ENV)
            room = FakeRoom(failures=1)

            async def go():
                ai = AI(config.ai, transport=ai_server(seen))
                meeting = action_items.Meeting("weekly", Path(d) / "weekly-1")
                worker = action_items.ActionItems(room, meeting, ai, config)  # type: ignore[arg-type]
                await worker.listen(FakeTrack(silence(0.3) + tone(1.2) + silence(1)))  # type: ignore[arg-type]
                await asyncio.gather(*list(meeting.pending))
                await worker.refresh()  # a list while the meeting goes on
                await worker.refresh()  # nothing new: no request
                folder = await worker.finish()
                await ai.close()
                return folder

            folder = asyncio.run(go())
            saved = json.loads((folder / "action-items.json").read_text(encoding="utf-8"))
            self.assertEqual([i["task"] for i in saved["items"]], ["Send the budget to finance", "Book the venue"])
            self.assertEqual(json.loads((folder / "meeting.json").read_text())["status"], "done")
            self.assertIn("Alice: I'll send the budget by Friday.", (folder / "transcript.txt").read_text(encoding="utf-8"))
        lists = [b for t, b in room.sent if t == "action-items"]
        self.assertEqual([l["final"] for l in lists], [False, True])
        self.assertEqual(lists[-1]["items"][0]["owner"], "Alice")
        chats = [json.loads(r.content) for r in seen if r.url.path == "/v1/chat/completions"]
        self.assertEqual(len(chats), 2)
        self.assertEqual(chats[0]["response_format"], {"type": "json_object"})
        self.assertTrue(chats[0]["messages"][1]["content"].startswith("Speakers: Alice"))

    def test_nothing_said(self):
        with tempfile.TemporaryDirectory() as d:
            config = action_items.Config.from_env(ENV)

            async def go():
                ai = AI(config.ai, transport=ai_server([]))
                worker = action_items.ActionItems(FakeRoom(), action_items.Meeting("weekly", Path(d) / "w"), ai, config)  # type: ignore[arg-type]
                folder = await worker.finish()
                await ai.close()
                return folder

            folder = asyncio.run(go())
            self.assertEqual(json.loads((folder / "meeting.json").read_text())["status"], "empty")

    def test_answer_that_is_not_json(self):
        with tempfile.TemporaryDirectory() as d:
            config = action_items.Config.from_env(ENV)

            async def go():
                ai = AI(config.ai, transport=ai_server([], answer="Sure! Here they are."))
                meeting = action_items.Meeting("weekly", Path(d) / "w")
                meeting.lines.append(action_items.Line(1, "Alice", "I'll do it."))
                worker = action_items.ActionItems(FakeRoom(), meeting, ai, config)  # type: ignore[arg-type]
                try:
                    await worker.finish()
                finally:
                    await ai.close()

            with self.assertRaisesRegex(ValueError, "JSON"):
                asyncio.run(go())
            self.assertEqual(json.loads((Path(d) / "w" / "meeting.json").read_text())["status"], "failed")


class FakeListeners:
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
        (folder / "action-items.json").write_bytes(b'{"items": []}')
        (folder / "meeting.json").write_text(json.dumps({"room": "weekly", "status": "done"}), encoding="utf-8")
        self.listeners = FakeListeners()
        handler = server.make_handler(PASSCODE, self.dir.name, None, self.listeners)  # type: ignore[arg-type]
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
        self.assertEqual(self.call("/api/action-items", {"room": "weekly"}, auth=False)[0], 401)
        self.assertEqual(self.call("/api/action-items", {"room": ""})[0], 400)
        self.assertEqual(self.call("/api/action-items", {"room": "weekly"})[0], 202)
        self.assertEqual(self.call("/api/action-items/stop", {"room": "weekly"})[0], 200)
        self.assertEqual((self.listeners.started, self.listeners.stopped), (["weekly"], ["weekly"]))
        status, body = self.call("/api/action-items")
        self.assertEqual((status, json.loads(body)["meetings"][0]["id"]), (200, "weekly-20261209-100000"))
        self.assertEqual(self.call("/api/action-items/weekly-20261209-100000/action-items.json"), (200, b'{"items": []}'))
        self.assertEqual(self.call("/api/action-items/weekly-20261209-100000/action-items.json", auth=False)[0], 401)
        self.assertEqual(self.call("/api/action-items/../meeting.json")[0], 404)


if __name__ == "__main__":
    unittest.main()
