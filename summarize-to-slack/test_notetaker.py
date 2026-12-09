"""Tests that run without a room, a model service or Slack: the utterance
cutter, the Slack message, the end of a meeting, the tokens and the HTTP API.

    python -m unittest
"""

from __future__ import annotations

import array
import asyncio
import datetime as dt
import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional

from purpleume import AccessToken, decode_token

import notetaker
import server

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"


def tone(seconds: float, rate: int = notetaker.RATE, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


class FakeServices:
    """/v1/audio/transcriptions, /v1/chat/completions and a Slack webhook at
    /slack/hook. ``slack_status`` lists the answers Slack gives, in order."""

    def __init__(self) -> None:
        self.heard: List[str] = []
        self.chats: List[Dict[str, Any]] = []
        self.posts: List[Dict[str, Any]] = []
        self.summary = "They planned the launch.\nDecisions:\n- launch on Monday\nAction items:\n- Ana writes the post"
        self.chat_status = 200
        self.slack_status: List[int] = []
        self.authorization: Optional[str] = None
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                if self.path == "/v1/audio/transcriptions":
                    fake.authorization = self.headers.get("authorization")
                    self.reply(200, json.dumps({"text": fake.heard.pop(0)}).encode())
                elif self.path == "/v1/chat/completions":
                    fake.chats.append(json.loads(body))
                    content = {"choices": [{"message": {"role": "assistant", "content": fake.summary}}]}
                    self.reply(fake.chat_status, json.dumps(content).encode())
                elif self.path == "/slack/hook":
                    status = fake.slack_status.pop(0) if fake.slack_status else 200
                    if status == 200:
                        fake.posts.append({"body": json.loads(body), "authorization": self.headers.get("authorization")})
                    self.reply(status, b"ok", {"retry-after": "0"} if status == 429 else {})
                else:
                    self.reply(404, b"{}")

            def reply(self, status: int, data: bytes, headers: Optional[Dict[str, str]] = None) -> None:
                self.send_response(status)
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, format: str, *args: object) -> None:
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % self.httpd.server_address[1]
        self.base_url, self.slack_url = base + "/v1", base + "/slack/hook"

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


def env(base_url: str = "https://api.example.com/v1", slack_url: str = "https://hooks.slack.com/services/T0/B0/x") -> Dict[str, str]:
    return {
        "PURPLEUME_API_SECRET": SECRET,
        "OPENAI_BASE_URL": base_url,
        "OPENAI_API_KEY": "model-key",
        "OPENAI_STT_MODEL": "whisper-test",
        "OPENAI_CHAT_MODEL": "gpt-test",
        "SLACK_WEBHOOK_URL": slack_url,
    }


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        config = notetaker.Config.from_env(env())
        self.assertTrue(config.captions)
        self.assertEqual(config.prompt, notetaker.PROMPT)
        for secret in (SECRET, "model-key", "hooks.slack.com"):
            self.assertNotIn(secret, repr(config))
        self.assertFalse(notetaker.Config.from_env(dict(env(), NOTETAKER_CAPTIONS="off")).captions)

    def test_missing_and_wrong(self):
        for name in ("PURPLEUME_API_SECRET", "OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL", "SLACK_WEBHOOK_URL"):
            broken = env()
            del broken[name]
            with self.assertRaisesRegex(ValueError, name):
                notetaker.Config.from_env(broken)
        with self.assertRaisesRegex(ValueError, "complete"):
            notetaker.Config.from_env(dict(env(), PURPLEUME_API_SECRET="pum_sk_short"))
        with self.assertRaisesRegex(ValueError, "SLACK_WEBHOOK_URL"):
            notetaker.Config.from_env(dict(env(), SLACK_WEBHOOK_URL="hooks.slack.com/services/x"))
        with self.assertRaisesRegex(ValueError, "NOTETAKER_CAPTIONS"):
            notetaker.Config.from_env(dict(env(), NOTETAKER_CAPTIONS="maybe"))
        with self.assertRaisesRegex(ValueError, "AGENT_VAD_LEVEL"):
            notetaker.Config.from_env(dict(env(), AGENT_VAD_LEVEL="loud"))


class UtterancesTest(unittest.TestCase):
    def test_speech_between_silences(self):
        cutter = notetaker.Utterances(notetaker.RATE, 500)
        pcm = tone(0.5, level=0) + tone(1.0) + tone(1.0, level=0)
        size = int(notetaker.RATE * notetaker.CHUNK) * 2
        out = [o for o in (cutter.feed(pcm[i : i + size]) for i in range(0, len(pcm), size)) if o]
        self.assertEqual(len(out), 1)
        self.assertTrue(1.0 < len(out[0]) / 2 / notetaker.RATE < 1.8)


class SlackMessageTest(unittest.TestCase):
    def test_head_and_escaping(self):
        start = dt.datetime(2026, 12, 9, 14, 0, tzinfo=dt.timezone.utc)
        message = notetaker.slack_message("meeting-1", start, start + dt.timedelta(minutes=25), ["Ana", "<!channel> Bo"],
                                          "Costs & dates <https://example.com|here>")
        self.assertEqual(list(message), ["text"])
        text = message["text"]
        self.assertTrue(text.startswith("*Meeting meeting-1*, 2026-12-09 14:00 UTC, 25 min, with Ana, &lt;!channel&gt; Bo\n\n"))
        self.assertIn("Costs &amp; dates &lt;https://example.com|here&gt;", text)
        self.assertNotIn("<", text)

    def test_long_transcript_keeps_the_end(self):
        at = dt.datetime(2026, 12, 9, 14, 0, tzinfo=dt.timezone.utc)
        lines = [notetaker.Line(at, "Ana", "x" * 1000) for _ in range(100)] + [notetaker.Line(at, "Bo", "the last words")]
        text = notetaker.transcript_text(lines)
        self.assertLessEqual(len(text), notetaker.TRANSCRIPT_LIMIT)
        self.assertTrue(text.endswith("Bo: the last words"))


class FakeRoom:
    state = "connected"

    def __init__(self) -> None:
        self.sent: List[Dict[str, Any]] = []

    async def send_message(self, payload: str, *, topic: str = "", to: Any = None) -> None:
        self.sent.append({"payload": json.loads(payload), "topic": topic, "to": to})


class MeetingTest(unittest.TestCase):
    def setUp(self):
        self.fake = FakeServices()
        self.config = notetaker.Config.from_env(env(self.fake.base_url, self.fake.slack_url))
        self.room = FakeRoom()

    def tearDown(self):
        self.fake.close()

    def meeting(self, said: List[tuple]) -> bool:
        async def go() -> bool:
            services = notetaker.Services(self.config)
            notes = notetaker.Notetaker(self.room, "meeting-1", services, self.config)
            for identity, name, text in said:
                self.fake.heard.append(text)
                await notes._heard(tone(1.0), identity, name)
            try:
                return await notes.finish()
            finally:
                await services.close()

        return asyncio.run(go())

    SAID = [("person-aaaaaa", "Ana", "Shall we launch on Monday?"), ("person-bbbbbb", "Bo", "Yes. Ana, can you write the post?")]

    def test_a_meeting_ends_in_slack(self):
        self.assertTrue(self.meeting(self.SAID))
        self.assertEqual(self.fake.authorization, "Bearer model-key")
        # Captions for everybody in the room, with the speaker's identity.
        self.assertEqual([m["topic"] for m in self.room.sent], ["transcript", "transcript"])
        self.assertIsNone(self.room.sent[0]["to"])
        self.assertEqual(self.room.sent[1]["payload"]["speaker"], "person-bbbbbb")
        # One summary request with the whole transcript and the speakers' names.
        self.assertEqual(len(self.fake.chats), 1)
        transcript = self.fake.chats[0]["messages"][1]["content"]
        self.assertRegex(transcript, r"\] Ana: Shall we launch on Monday\?\n\[\d\d:\d\d\] Bo: Yes")
        # One Slack message, with no model key on it.
        self.assertEqual(len(self.fake.posts), 1)
        text = self.fake.posts[0]["body"]["text"]
        self.assertIsNone(self.fake.posts[0]["authorization"])
        self.assertIn("*Meeting meeting-1*", text)
        self.assertIn("with Ana, Bo", text)
        self.assertIn("- Ana writes the post", text)

    def test_no_captions(self):
        self.config = notetaker.Config.from_env(dict(env(self.fake.base_url, self.fake.slack_url), NOTETAKER_CAPTIONS="off"))
        self.assertTrue(self.meeting(self.SAID))
        self.assertEqual(self.room.sent, [])

    def test_nothing_said_posts_nothing(self):
        self.assertFalse(self.meeting([]))
        self.assertEqual(self.fake.chats, [])
        self.assertEqual(self.fake.posts, [])

    def test_the_model_fails(self):
        self.fake.chat_status = 500
        self.assertTrue(self.meeting(self.SAID))
        self.assertIn("could not be written", self.fake.posts[0]["body"]["text"])

    def test_slack_is_busy_then_answers(self):
        self.fake.slack_status = [429, 503]
        self.assertTrue(self.meeting(self.SAID))
        self.assertEqual(len(self.fake.posts), 1)

    def test_slack_refuses(self):
        self.fake.slack_status = [404]  # a webhook that was removed: no second try
        self.assertFalse(self.meeting(self.SAID))
        self.assertEqual(self.fake.slack_status, [])
        self.assertEqual(self.fake.posts, [])


class TokenTest(unittest.TestCase):
    def test_notetaker_token(self):
        claims = decode_token(notetaker.mint_token(AccessToken(SECRET), "meeting-1")).claims
        self.assertEqual((claims["sub"], claims["room"], claims["maxResolution"]), ("notetaker", "meeting-1", "audio"))
        self.assertFalse(claims["grants"]["publish"])
        self.assertTrue(claims["grants"]["message"])

    def test_person_token(self):
        claims = decode_token(server.mint_person_token(AccessToken(SECRET), "meeting-1", "person-aaaaaa", "Ana")).claims
        self.assertEqual(claims["maxResolution"], "audio")  # the same in the whole room
        self.assertEqual(claims["grants"]["sources"], ["microphone"])
        self.assertFalse(claims["grants"]["message"])

    def test_passcode_and_name(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for given, expected, status in (("wrong", PASSCODE, 401), (None, PASSCODE, 401), ("short", "short", 503)):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(given, expected)
            self.assertEqual(e.exception.status, status)
        self.assertEqual(server.clean_name("  Ana\n  Silva "), "Ana Silva")
        self.assertEqual(len(server.clean_name("x" * 100)), 40)
        for name in ("", "   ", None, 7):
            with self.assertRaises(server.Refused):
                server.clean_name(name)


class FakeMeetings(server.Meetings):
    """Meetings whose note-taker waits until ``end`` instead of joining a room."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.started: List[str] = []
        self.end = asyncio.Event()

    async def _run(self, room: str) -> None:
        self.started.append(room)
        await self.end.wait()


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.loop = asyncio.new_event_loop()
        self.thread = threading.Thread(target=self.loop.run_forever, daemon=True)
        self.thread.start()
        config = notetaker.Config.from_env(env())
        self.meetings = asyncio.run_coroutine_threadsafe(self._meetings(config), self.loop).result()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(server.API(PASSCODE, config, None, self.meetings)))
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    async def _meetings(self, config: notetaker.Config) -> FakeMeetings:
        return FakeMeetings(asyncio.get_running_loop(), config, limit=1)

    async def _end(self) -> None:
        """Lets the waiting note-takers finish before the loop stops."""
        self.meetings.end.set()
        await asyncio.sleep(0.05)

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        asyncio.run_coroutine_threadsafe(self._end(), self.loop).result(5)
        self.loop.call_soon_threadsafe(self.loop.stop)
        self.thread.join(5)
        self.loop.close()

    def post(self, body: Dict[str, Any]) -> tuple:
        req = urllib.request.Request(self.base + "/api/token", data=json.dumps(body).encode(),
                                     headers={"content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read())

    def test_health_and_page(self):
        with urllib.request.urlopen(self.base + "/healthz", timeout=5) as res:
            self.assertEqual(res.status, 200)
        with urllib.request.urlopen(self.base + "/", timeout=5) as res:
            self.assertIn(b"join-form", res.read())

    def test_a_meeting(self):
        self.assertEqual(self.post({"passcode": "wrong", "name": "Ana"})[0], 401)
        self.assertEqual(self.post({"passcode": PASSCODE})[0], 400)
        status, first = self.post({"passcode": PASSCODE, "name": "Ana"})
        self.assertEqual(status, 200)
        self.assertTrue(first["room"].startswith("meeting-"))
        self.assertEqual(first["notetaker"], "notetaker")
        self.assertEqual(self.meetings.started, [first["room"]])
        claims = decode_token(first["token"]).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"]), (first["room"], first["identity"], "Ana"))

        # One note-taker at a time here (MAX_MEETINGS=1).
        self.assertEqual(self.post({"passcode": PASSCODE, "name": "Cy"})[0], 503)

        # A second person joins the running meeting: no second note-taker.
        status, second = self.post({"passcode": PASSCODE, "name": "Bo", "room": first["room"]})
        self.assertEqual(status, 200)
        self.assertEqual(second["room"], first["room"])
        self.assertNotEqual(second["identity"], first["identity"])
        self.assertEqual(len(self.meetings.started), 1)

        # The page reconnects with its identity.
        status, again = self.post({"passcode": PASSCODE, "name": "Bo", "room": first["room"], "identity": second["identity"]})
        self.assertEqual(decode_token(again["token"]).claims["sub"], second["identity"])
        # Only identities of this server's shape are taken.
        status, other = self.post({"passcode": PASSCODE, "name": "Bo", "room": first["room"], "identity": "notetaker"})
        self.assertNotEqual(decode_token(other["token"]).claims["sub"], "notetaker")

        self.assertEqual(self.post({"passcode": PASSCODE, "name": "Bo", "room": "meeting-other"})[0], 404)

    def test_not_configured(self):
        api = server.API(PASSCODE, None, "Set SLACK_WEBHOOK_URL (see .env.example).", None)
        with self.assertRaises(server.Refused) as e:
            api.token({"passcode": PASSCODE, "name": "Ana"})
        self.assertEqual(e.exception.status, 503)
        self.assertIn("SLACK_WEBHOOK_URL", str(e.exception))


if __name__ == "__main__":
    unittest.main()
