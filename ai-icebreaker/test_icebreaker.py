"""Tests without network: pytest (or python -m unittest)."""

from __future__ import annotations

import array
import asyncio
import json
import math
import random
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import httpx
from purpleume import AccessToken, decode_token

import icebreaker
import prompts
import server

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])


def tone(seconds: float, level: int = 8000, rate: int = 16000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def config(**kw: object) -> icebreaker.Config:
    return icebreaker.Config(api_secret=SECRET, **kw)  # type: ignore[arg-type]


class PacerTest(unittest.TestCase):
    def test_a_silence_calls_for_a_prompt(self):
        p = icebreaker.Pacer(config(silence=8, min_gap=30), now=0)
        p.heard(tone(0.02), 5)  # someone talks at 5 s
        self.assertFalse(p.due(12))
        self.assertTrue(p.due(13))

    def test_quiet_sound_is_silence(self):
        p = icebreaker.Pacer(config(silence=8, level=400), now=0)
        p.heard(tone(0.02, level=100), 5)
        p.heard(tone(0.02, level=100), 10)
        self.assertTrue(p.due(13))

    def test_no_prompt_before_any_sound_arrives(self):
        p = icebreaker.Pacer(config(silence=8), now=0)
        self.assertFalse(p.due(60))  # the media connection may still be starting
        p.heard(tone(0.02, level=0), 60)
        self.assertFalse(p.due(67))
        self.assertTrue(p.due(68))

    def test_gap_and_cap(self):
        p = icebreaker.Pacer(config(silence=8, min_gap=30, max_prompts=2), now=0)
        p.heard(tone(0.02, level=0), 0)
        p.sent_one(10)
        self.assertFalse(p.due(25))  # silent for 15 s, but only 15 s since the card
        self.assertTrue(p.due(40))
        p.sent_one(40)
        self.assertFalse(p.due(1000))  # the cap
        self.assertFalse(p.may_next(1000))

    def test_next_is_answered_quickly_but_not_twice_at_once(self):
        p = icebreaker.Pacer(config(), now=0)
        self.assertTrue(p.may_next(0))
        p.sent_one(0)
        self.assertFalse(p.may_next(1))
        self.assertTrue(p.may_next(3))


class CallTest(unittest.TestCase):
    def test_card_and_votes(self):
        c = icebreaker.Call("pair-1", ["music"], config(), icebreaker.Pacer(config(), 0))
        card = json.loads(c.card("Which song?"))
        self.assertEqual(card["text"], "Which song?")
        self.assertRegex(card["id"], "^[0-9a-f]{8}$")
        c.used.append("Which song?")
        line = c.vote(json.dumps({"text": "Which song?", "up": True}), "guest-1")
        assert line is not None
        self.assertEqual((line["room"], line["from"], line["prompt"], line["up"]), ("pair-1", "guest-1", "Which song?", True))
        self.assertIsNone(c.vote(json.dumps({"text": "Something else", "up": True}), "guest-1"))  # not sent here
        self.assertIsNone(c.vote("not json", "guest-1"))
        self.assertIsNone(c.vote(json.dumps({"text": "Which song?", "up": "yes"}), "guest-1"))


class FakeRoom:
    def __init__(self, participants: int) -> None:
        self.participants = [object()] * participants
        self.state = "connected"


class WatchTest(unittest.TestCase):
    def test_prompts_on_silence_and_on_next_then_leaves(self):
        clock = [0.0]
        c = icebreaker.Call("pair-1", [], config(silence=2, min_gap=5, max_prompts=3), icebreaker.Pacer(config(), 0), clock=lambda: clock[0])
        c.pacer = icebreaker.Pacer(c.config, 0)
        c.pacer.hearing = True  # sound has arrived
        room = FakeRoom(2)
        nexts: "asyncio.Queue[str]" = asyncio.Queue()
        sent = []

        async def send_prompt():
            sent.append(clock[0])
            c.pacer.sent_one(clock[0])

        async def go():
            async def tick():
                for second in range(1, 30):
                    await asyncio.sleep(0.01)
                    clock[0] = float(second)
                    if second == 4:
                        nexts.put_nowait("guest-1")
                    if second == 12:
                        room.participants = [object()]  # one of the pair left
            ticker = asyncio.create_task(tick())
            real_wait_for = asyncio.wait_for

            async def short_wait(aw, timeout):  # the loop's 1 s wait, shortened
                return await real_wait_for(aw, 0.01)

            icebreaker.asyncio.wait_for = short_wait  # type: ignore[assignment]
            try:
                await icebreaker.watch(room, c, nexts, send_prompt)  # type: ignore[arg-type]
            finally:
                icebreaker.asyncio.wait_for = real_wait_for  # type: ignore[assignment]
                ticker.cancel()

        asyncio.run(go())
        self.assertGreaterEqual(len(sent), 2)
        self.assertLessEqual(len(sent), 3)  # the cap
        self.assertEqual(sent[0], 2.0)  # the first silence

    def test_gives_up_when_the_pair_never_comes(self):
        clock = [0.0]
        c = icebreaker.Call("pair-1", [], config(), icebreaker.Pacer(config(), 0), clock=lambda: clock[0])
        room = FakeRoom(1)

        async def go():
            async def tick():
                while True:
                    await asyncio.sleep(0.01)
                    clock[0] += 10
            t = asyncio.create_task(tick())
            await asyncio.wait_for(icebreaker.watch(room, c, asyncio.Queue(), None), 5)  # type: ignore[arg-type]
            t.cancel()

        asyncio.run(go())


class PromptsTest(unittest.TestCase):
    def test_filter(self):
        self.assertTrue(prompts.allowed("What language do you speak at home?"))
        for bad in ("How old are you?", "What is your salary?", "Who did you vote for in the election?", "x" * 201, "two\nlines"):
            self.assertFalse(prompts.allowed(bad), bad)
        self.assertTrue(all(prompts.allowed(p) for ps in prompts.PROMPTS.values() for p in ps + prompts.GENERAL))

    def test_pick_prefers_shared_interests_and_does_not_repeat(self):
        rng = random.Random(1)
        used = []
        for _ in range(len(prompts.PROMPTS["music"])):
            p = prompts.pick(["music"], used, rng)
            self.assertIn(p, prompts.PROMPTS["music"])
            used.append(p)
        self.assertIn(prompts.pick(["music"], used, rng), prompts.GENERAL)
        self.assertIsNone(prompts.pick([], prompts.GENERAL))

    def test_clean(self):
        self.assertEqual(prompts.clean('1. "What is your favourite snack?"\nMore text'), "What is your favourite snack?")

    def test_llm_prompt_and_fallback(self):
        seen = []
        answers = iter(["- What song makes you dance?", "How old are you?", "500"])

        def answer(request: httpx.Request) -> httpx.Response:
            seen.append(json.loads(request.content))
            text = next(answers)
            if text == "500":
                return httpx.Response(500)
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        async def go():
            g = prompts.Generator(prompts.LLMConfig("http://127.0.0.1:9/v1", "m", "k"), transport=httpx.MockTransport(answer))
            try:
                return [await g.prompt(["music"], []), await g.prompt(["music"], []), await g.prompt(["music"], [])]
            finally:
                await g.close()

        good, filtered, failed = asyncio.run(go())
        self.assertEqual(good, "What song makes you dance?")
        self.assertIn(filtered, prompts.PROMPTS["music"])  # refused by the filter: from the list
        self.assertIn(failed, prompts.PROMPTS["music"])  # the server failed: from the list
        self.assertEqual(seen[0]["model"], "m")
        self.assertIn("music", seen[0]["messages"][1]["content"])

    def test_llm_config(self):
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            prompts.LLMConfig.from_env({"OPENAI_BASE_URL": "http://x/v1"})
        self.assertNotIn("secret-key", repr(prompts.LLMConfig("http://x/v1", "m", "secret-key")))


class ConfigTest(unittest.TestCase):
    def test_defaults_and_errors(self):
        c = icebreaker.Config.from_env({"PURPLEUME_API_SECRET": SECRET})
        self.assertEqual((c.silence, c.min_gap, c.max_prompts, c.llm), (8.0, 30.0, 6, None))
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            icebreaker.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "not a complete"):
            icebreaker.Config.from_env({"PURPLEUME_API_SECRET": SECRET[:-1]})
        with self.assertRaisesRegex(ValueError, "ICEBREAKER_SILENCE"):
            icebreaker.Config.from_env({"PURPLEUME_API_SECRET": SECRET, "ICEBREAKER_SILENCE": "1"})
        with self.assertRaisesRegex(ValueError, "ICEBREAKER_MODE"):
            icebreaker.Config.from_env({"PURPLEUME_API_SECRET": SECRET, "ICEBREAKER_MODE": "x"})


class TokenTest(unittest.TestCase):
    def test_icebreaker_publishes_nothing(self):
        claims = decode_token(icebreaker.mint_token(AccessToken(SECRET), "pair-1")).claims
        self.assertEqual((claims["room"], claims["sub"]), ("pair-1", "icebreaker"))
        self.assertEqual(claims["grants"], {"publish": False, "subscribe": True, "sources": [], "message": True})


class MatcherTest(unittest.TestCase):
    def test_two_visitors_make_a_pair(self):
        m = server.Matcher("pair")
        a, pair = m.join("Ana", ["music", "food"])
        self.assertIsNone(pair)
        self.assertIsNone(m.get(a.secret).room)
        b, pair = m.join("Ben", ["food", "games"])
        assert pair is not None
        room, shared = pair
        self.assertRegex(room, "^pair-[0-9a-f]{12}$")
        self.assertEqual(shared, ["food"])
        self.assertEqual((m.get(a.secret).room, m.get(a.secret).partner), (room, "Ben"))
        self.assertEqual(m.get(b.secret).partner, "Ana")
        self.assertNotEqual(a.identity, b.identity)
        c, pair = m.join("Cleo", [])
        self.assertIsNone(pair)  # the next pair starts with Cleo

    def test_no_shared_interest_uses_both(self):
        m = server.Matcher()
        m.join("Ana", ["music"])
        _, (room, shared) = m.join("Ben", ["games"])
        self.assertEqual(shared, ["games", "music"])

    def test_an_idle_ticket_leaves_the_queue(self):
        now = [0.0]
        m = server.Matcher(clock=lambda: now[0])
        a, _ = m.join("Ana", [])
        now[0] = server.TICKET_IDLE + 1
        _, pair = m.join("Ben", [])
        self.assertIsNone(pair)
        self.assertIsNone(m.get(a.secret))

    def test_parse(self):
        self.assertEqual(server.parse_match({"name": " Ana ", "interests": ["music", "music"]}), ("Ana", ["music"], None))
        for bad in ({}, {"name": ""}, {"name": "x" * 41}, {"name": "Ana", "interests": ["nope"]}, {"name": "a\nb"}, None):
            self.assertIsNotNone(server.parse_match(bad)[2], bad)


class HttpTest(unittest.TestCase):
    """The HTTP answers, with a real server on a free port and no icebreakers."""

    def setUp(self):
        handler = server.make_handler(AccessToken(SECRET), server.Matcher("pair"), None, server.RateLimit(1000), False)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()

    def call(self, path, body=None):
        req = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(), method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_health_and_page(self):
        self.assertEqual(self.call("/healthz"), (200, b"ok"))
        status, page = self.call("/")
        self.assertEqual(status, 200)
        self.assertIn(b"Find someone", page)
        self.assertEqual(self.call("/nope")[0], 404)

    def test_match_poll_token(self):
        a = json.loads(self.call("/api/match", {"name": "Ana", "interests": ["music"]})[1])["ticket"]
        self.assertEqual(json.loads(self.call("/api/poll", {"ticket": a})[1]), {"status": "waiting"})
        b = json.loads(self.call("/api/match", {"name": "Ben", "interests": []})[1])["ticket"]
        ra = json.loads(self.call("/api/poll", {"ticket": a})[1])
        rb = json.loads(self.call("/api/poll", {"ticket": b})[1])
        self.assertEqual((ra["status"], ra["room"], ra["partner"], ra["icebreaker"]), ("matched", rb["room"], "Ben", "icebreaker"))
        claims = decode_token(ra["token"]).claims
        self.assertEqual((claims["room"], claims["sub"], claims["name"]), (ra["room"], ra["identity"], "Ana"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["camera", "microphone"], "message": True})
        self.assertEqual(claims["exp"] - claims["iat"], 600)
        # Polling again is how a reconnect gets a fresh token for the same identity.
        again = json.loads(self.call("/api/poll", {"ticket": a})[1])
        self.assertEqual(decode_token(again["token"]).claims["sub"], ra["identity"])

    def test_refusals(self):
        self.assertEqual(self.call("/api/match", {"name": ""})[0], 400)
        self.assertEqual(self.call("/api/poll", {"ticket": "made-up"})[0], 404)
        self.assertEqual(self.call("/api/other", {})[0], 404)

    def test_rate_limit(self):
        limit = server.RateLimit(2, clock=lambda: 0.0)
        self.assertEqual([limit.allow("a"), limit.allow("a"), limit.allow("a"), limit.allow("b")], [True, True, False, True])


if __name__ == "__main__":
    unittest.main()
