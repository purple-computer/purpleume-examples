"""Tests without network or keys: python -m unittest (or pytest).

A made-up OpenAI-compatible server runs on 127.0.0.1 for the embeddings, the
model and the speech (its embeddings count words, so close passages share
words), and the room is replaced by small fakes."""

from __future__ import annotations

import array
import asyncio
import hashlib
import json
import math
import re
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List

from purpleume import decode_token

import agent
import server
from knowledge import Knowledge, OpenAIStyle, Passage, RAGConfig, read_documents, split_document
from speech import to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
STOP = {"a", "an", "the", "is", "are", "for", "of", "how", "much", "what", "do", "i", "you", "it", "to", "and", "or", "on", "at", "by", "in"}


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def words_vector(text: str, dims: int = 256) -> List[float]:
    v = [0.0] * dims
    for word in re.findall(r"[a-z0-9]+", text.lower()):
        if word not in STOP:
            v[int(hashlib.sha256(word.encode()).hexdigest(), 16) % dims] += 1.0
    return v


class FakeOpenAI:
    """/v1/embeddings, /v1/chat/completions, /v1/audio/transcriptions and /v1/audio/speech."""

    def __init__(self) -> None:
        self.heard: List[str] = []
        self.chats: List[Dict[str, Any]] = []
        self.embedded: List[List[str]] = []
        self.spoken: List[str] = []
        self.authorization = None
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                fake.authorization = self.headers.get("authorization")
                if self.path == "/v1/embeddings":
                    request = json.loads(body)
                    fake.embedded.append(request["input"])
                    data = [{"object": "embedding", "index": i, "embedding": words_vector(t)} for i, t in enumerate(request["input"])]
                    self.reply(200, "application/json", json.dumps({"object": "list", "data": data[::-1]}).encode())
                elif self.path == "/v1/chat/completions":
                    request = json.loads(body)
                    fake.chats.append(request)
                    content = "An electric bike needs a deposit of 300 dollars. It is released within three working days."
                    self.reply(200, "application/json", json.dumps({"choices": [{"message": {"role": "assistant", "content": content}}]}).encode())
                elif self.path == "/v1/audio/transcriptions":
                    self.reply(200, "application/json", json.dumps({"text": fake.heard.pop(0)}).encode())
                elif self.path == "/v1/audio/speech":
                    fake.spoken.append(json.loads(body)["input"])
                    self.reply(200, "audio/wav", to_wav(tone(0.3, 22050), 22050))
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
        "OPENAI_CHAT_MODEL": "gpt-test",
        "OPENAI_EMBEDDING_MODEL": "embed-test",
        "OPENAI_STT_MODEL": "whisper-test",
        "OPENAI_TTS_MODEL": "tts-test",
        "OPENAI_TTS_VOICE": "alloy",
        "RAG_MIN_SCORE": "0.1",
    }


ENV = env("https://api.example.com/v1")


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = agent.Config.from_env(ENV)
        self.assertEqual((c.rag.embedding_model, c.rag.docs_dir, c.rag.top_k), ("embed-test", "docs", 3))
        self.assertEqual(c.speech.base_url, "https://api.example.com/v1")
        self.assertNotIn("model-key", repr(c.rag) + repr(c.speech))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_EMBEDDING_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_EMBEDDING_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "RAG_TOP_K"):
            agent.Config.from_env({**ENV, "RAG_TOP_K": "20"})
        with self.assertRaisesRegex(ValueError, "RAG_TOP_K"):
            agent.Config.from_env({**ENV, "RAG_MIN_SCORE": "high"})


class DocumentsTest(unittest.TestCase):
    def test_headings_and_long_sections(self):
        long = "\n\n".join("Paragraph %d. " % i + "word " * 60 for i in range(5))
        passages = split_document("a.md", "Intro line.\n\n# One\n\nFirst.\n\nSecond.\n\n## Two\n" + long)
        self.assertEqual(passages[0], Passage("a.md", "", "Intro line."))
        self.assertEqual(passages[1], Passage("a.md", "One", "First.\n\nSecond."))
        self.assertTrue(all(p.heading == "Two" for p in passages[2:]))
        self.assertGreater(len(passages), 3)  # the long section is cut between paragraphs
        self.assertTrue(all(len(p.text) < 1000 for p in passages))

    def test_the_documents_of_the_example(self):
        passages = read_documents(str(Path(__file__).parent / "docs"))
        self.assertEqual({p.source for p in passages}, {"rentals.md", "repairs.md", "shop.md"})
        self.assertIn(("rentals.md", "Deposits"), [(p.source, p.heading) for p in passages])

    def test_no_documents(self):
        with tempfile.TemporaryDirectory() as empty:
            with self.assertRaisesRegex(ValueError, "No .md or .txt"):
                read_documents(empty)


class FakeRoom:
    def __init__(self):
        self.sent = []

    async def send_message(self, payload, *, topic=None, to=None):
        self.sent.append((topic, json.loads(payload)))


class FakeVoice:
    def __init__(self):
        self.pushed = []

    async def push(self, pcm):
        self.pushed.append(pcm)

    async def drain(self):
        pass

    def clear(self):
        return 0.0


class AnswerTest(unittest.TestCase):
    def setUp(self):
        self.fake = FakeOpenAI()
        self.addCleanup(self.fake.close)
        self.config = agent.Config.from_env(env(self.fake.base_url))

    def test_a_question_finds_its_passage_and_the_sources_reach_the_room(self):
        questions = ["How much is the deposit for an electric bike?", "Are you open in November?"]
        self.fake.heard = list(questions)
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            api = OpenAIStyle(self.config.rag)
            try:
                knowledge = await Knowledge.load(self.config.rag, api)
                a = agent.Agent(room, voice, self.config, knowledge, api)  # type: ignore[arg-type]
                try:
                    await a._converse(tone(1), "guest-abc123")
                    await a._converse(tone(1), "guest-abc123")
                finally:
                    await a.close()
                return knowledge
            finally:
                await api.close()

        knowledge = asyncio.run(go())
        self.assertEqual(self.fake.authorization, "Bearer model-key")
        # One request embeds every passage; then one per question.
        self.assertEqual(len(self.fake.embedded[0]), len(knowledge.passages))
        self.assertEqual(self.fake.embedded[1:], [[q] for q in questions])
        sources = [b["sources"] for t, b in room.sent if t == "agent.sources"]
        self.assertEqual(sources[0][0], {"file": "rentals.md", "heading": "Deposits"})
        self.assertEqual(sources[1][0], {"file": "shop.md", "heading": "Opening hours"})
        # The passage went to the model inside the system message, with the question after it.
        first = self.fake.chats[0]["messages"]
        self.assertEqual(first[0]["role"], "system")
        self.assertIn("$300 for an electric bike", first[0]["content"])
        self.assertEqual(first[-1], {"role": "user", "content": "How much is the deposit for an electric bike?"})
        # The second question carries the first turn as history.
        self.assertEqual([m["role"] for m in self.fake.chats[1]["messages"]], ["system", "user", "assistant", "user"])
        self.assertEqual(self.fake.spoken[:2], ["An electric bike needs a deposit of 300 dollars.",
                                                "It is released within three working days."])
        callers = [b["text"] for t, b in room.sent if t == "transcript" and b.get("speaker") == "guest-abc123"]
        self.assertEqual(callers, questions)
        self.assertEqual([b["state"] for t, b in room.sent if t == "agent.state"], ["thinking", "speaking"] * 2)

    def test_nothing_close_enough(self):
        config = RAGConfig.from_env({**env(self.fake.base_url), "RAG_MIN_SCORE": "0.99"})

        async def go():
            api = OpenAIStyle(config)
            try:
                knowledge = await Knowledge.load(config, api)
                return knowledge.closest((await api.embed(["zebra quantum"]))[0], 3, config.min_score)
            finally:
                await api.close()

        self.assertEqual(asyncio.run(go()), [])

    def test_sources_once_each(self):
        p = Passage("a.md", "One", "x")
        self.assertEqual(agent.sources([p, p, Passage("b.md", "", "y")]),
                         [{"file": "a.md", "heading": "One"}, {"file": "b.md", "heading": ""}])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "docs-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("docs-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "docs-1", "guest-abcdef")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)


class FakeConversations:
    def __init__(self, limit=1):
        self.started, self.limit = [], limit

    def start(self):
        if len(self.started) >= self.limit:
            raise server.Refused(503, "Every agent is busy. Try again in a minute.")
        self.started.append(True)
        return "docs-%d" % len(self.started)

    def active(self, room):
        return room == "docs-1"


class HTTPTest(unittest.TestCase):
    def setUp(self):
        self.config = agent.Config.from_env(ENV)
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
        self.assertEqual(self.call("/docs/rentals.md")[0], 404)

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong"})[0], 401)
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("docs-1", body["identity"]))
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        status, _ = self.call("/api/token", {"passcode": PASSCODE, "room": "docs-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "docs-1", "identity": "agent"})[0], 404)


class ConversationsTest(unittest.TestCase):
    def test_refused_until_the_documents_are_read(self):
        fake = FakeOpenAI()
        self.addCleanup(fake.close)
        config = agent.Config.from_env(env(fake.base_url))

        async def go():
            conversations = server.Conversations(asyncio.get_running_loop(), config, 1)
            with self.assertRaises(server.Refused) as e:
                conversations.start()
            self.assertIn("Reading the documents", str(e.exception))
            await conversations.load()
            self.assertIsNone(conversations.problem)
            self.assertGreater(len(conversations.knowledge.passages), 5)
            await conversations.api.close()

            broken = server.Conversations(asyncio.get_running_loop(), agent.Config.from_env({**env(fake.base_url), "DOCS_DIR": "missing"}), 1)
            await broken.load()
            self.assertIn("could not be read", broken.problem)
            await broken.api.close()

        asyncio.run(go())


if __name__ == "__main__":
    unittest.main()
