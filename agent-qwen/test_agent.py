"""Tests without network or keys: python -m unittest (or pytest).

The Qwen endpoint and the speech server are replaced by httpx.MockTransport,
and the room by small fakes."""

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

import httpx
from purpleume import decode_token

import agent
import server
from qwen import Qwen, QwenConfig, ThinkFilter, sentences
from speech import Speech, SpeechConfig, language_code, to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])
PASSCODE = "correct horse battery"
ENV = {
    "PURPLEUME_API_SECRET": SECRET,
    "OPENAI_BASE_URL": "https://qwen.example.com/v1",
    "OPENAI_API_KEY": "qwen-key",
    "OPENAI_CHAT_MODEL": "Qwen/Qwen3-8B",
    "SPEECH_BASE_URL": "http://127.0.0.1:8000/v1",
    "OPENAI_STT_MODEL": "whisper",
    "OPENAI_TTS_MODEL": "kokoro",
    "OPENAI_TTS_VOICES": "en=af_heart, ja=jf_alpha, zh=zf_xiaobei",
}


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 24000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 24000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


async def collect(aiter):
    return [x async for x in aiter]


async def pieces(*parts):
    for p in parts:
        yield p


class UtterancesTest(unittest.TestCase):
    def test_one_utterance(self):
        u = agent.Utterances(24000, 500)
        events = [e for e in (u.feed(c) for c in chunks(silence(1) + tone(1.5) + silence(1.5))) if e is not None]
        self.assertEqual(events[0], "start")
        self.assertEqual(len(events), 2)
        self.assertGreater(len(events[1]) / 2 / 24000, 1.5)


class ConfigTest(unittest.TestCase):
    def test_complete(self):
        c = agent.Config.from_env(ENV)
        self.assertEqual((c.qwen.base_url, c.qwen.model, c.qwen.disable_thinking), ("https://qwen.example.com/v1", "Qwen/Qwen3-8B", True))
        self.assertEqual(c.speech.voices, (("en", "af_heart"), ("ja", "jf_alpha"), ("zh", "zf_xiaobei")))
        self.assertIsNone(c.speech.api_key)  # the Qwen key does not go to another server

    def test_one_server_for_both(self):
        env = {k: v for k, v in ENV.items() if k != "SPEECH_BASE_URL"}
        c = agent.Config.from_env(env)
        self.assertEqual((c.speech.base_url, c.speech.api_key), ("https://qwen.example.com/v1", "qwen-key"))

    def test_missing_and_wrong(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})
        with self.assertRaisesRegex(ValueError, "OPENAI_CHAT_MODEL"):
            agent.Config.from_env({**ENV, "OPENAI_CHAT_MODEL": ""})
        with self.assertRaisesRegex(ValueError, "OPENAI_TTS_VOICES"):
            agent.Config.from_env({**ENV, "OPENAI_TTS_VOICES": "af_heart"})
        with self.assertRaisesRegex(ValueError, "QWEN_DISABLE_THINKING"):
            agent.Config.from_env({**ENV, "QWEN_DISABLE_THINKING": "maybe"})

    def test_keys_stay_out_of_repr(self):
        c = agent.Config.from_env(ENV)
        self.assertNotIn("qwen-key", repr(c.qwen) + repr(c.speech))

    def test_voice_per_language(self):
        c = SpeechConfig.from_env(ENV)
        self.assertEqual(c.voice("ja"), ("ja", "jf_alpha"))
        self.assertEqual(c.voice("fr"), ("en", "af_heart"))  # no French voice: the first one
        self.assertEqual(c.voice(None), ("en", "af_heart"))

    def test_language_code(self):
        self.assertEqual([language_code(x) for x in ("japanese", "Chinese", "en", "zh-CN", "", None)], ["ja", "zh", "en", "zh", None, None])


class QwenTest(unittest.TestCase):
    def test_streamed_chat_without_reasoning(self):
        seen = []

        def answer(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            events = [
                {"choices": [{"delta": {"role": "assistant", "reasoning_content": "The user asks..."}}]},
                {"choices": [{"delta": {"content": "<thi"}}]},
                {"choices": [{"delta": {"content": "nk>hidden</think>你好"}}]},
                {"choices": [{"delta": {"content": "，欢迎光临。"}}]},
                {"choices": []},
            ]
            body = "".join("data: %s\n\n" % json.dumps(e, ensure_ascii=False) for e in events) + ": keep-alive\n\ndata: [DONE]\n\n"
            return httpx.Response(200, content=body.encode())

        async def go():
            q = Qwen(QwenConfig.from_env(ENV), transport=httpx.MockTransport(answer))
            try:
                return await collect(q.chat([{"role": "user", "content": "你好"}]))
            finally:
                await q.close()

        self.assertEqual("".join(asyncio.run(go())), "你好，欢迎光临。")
        body = json.loads(seen[0].content)
        self.assertEqual((body["model"], body["stream"]), ("Qwen/Qwen3-8B", True))
        self.assertEqual(body["chat_template_kwargs"], {"enable_thinking": False})
        self.assertEqual(body["messages"][0]["role"], "system")
        self.assertEqual(seen[0].headers["authorization"], "Bearer qwen-key")

    def test_thinking_switch_can_be_left_out(self):
        q = QwenConfig.from_env({**ENV, "QWEN_DISABLE_THINKING": "false"})
        self.assertNotIn("chat_template_kwargs", Qwen(q).request([]))

    def test_error(self):
        async def go():
            q = Qwen(QwenConfig.from_env(ENV), transport=httpx.MockTransport(lambda r: httpx.Response(401, json={"error": "bad key"})))
            try:
                await collect(q.chat([]))
            finally:
                await q.close()

        with self.assertRaisesRegex(RuntimeError, "401"):
            asyncio.run(go())

    def test_think_filter(self):
        f = ThinkFilter()
        self.assertEqual("".join(f.feed(p) for p in ["Hi <", "think>a < b</th", "ink> there"]), "Hi  there")


class SentencesTest(unittest.TestCase):
    def test_english(self):
        got = asyncio.run(collect(sentences(pieces("Sure. The weather", " is fine today. Bring", " an umbrella anyway"))))
        self.assertEqual(got, ["Sure. The weather is fine today.", "Bring an umbrella anyway"])

    def test_a_piece_ending_in_a_short_sentence_and_a_space_keeps_the_space(self):
        got = asyncio.run(collect(sentences(pieces("Here we go. ", "What would you like to talk about today?"))))
        self.assertEqual(got, ["Here we go. What would you like to talk about today?"])
        got = asyncio.run(collect(sentences(pieces("Okay. ", "Yes. ", "Let us begin with the first question."))))
        self.assertEqual(got, ["Okay. Yes. Let us begin with the first question."])

    def test_japanese(self):
        got = asyncio.run(collect(sentences(pieces("今日は晴れです。午後から", "雨が降るかもしれません。傘を"))))
        self.assertEqual(got, ["今日は晴れです。午後から雨が降るかもしれません。", "傘を"])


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


class ConverseTest(unittest.TestCase):
    """Two turns in two languages through made-up speech and Qwen servers."""

    def test_answer_in_the_language_heard(self):
        heard = iter([("Do you have this in blue?", "english"), ("青はありますか？", "japanese")])
        voices = []

        def speech_server(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/v1/audio/transcriptions":
                self.assertIn(b"verbose_json", request.content)
                text, language = next(heard)
                return httpx.Response(200, json={"text": text, "language": language})
            if request.url.path == "/v1/audio/speech":
                voices.append(json.loads(request.content)["voice"])
                return httpx.Response(200, content=to_wav(tone(0.3, 22050), 22050))
            return httpx.Response(404)

        def qwen_server(request: httpx.Request) -> httpx.Response:
            last = json.loads(request.content)["messages"][-1]["content"]
            text = "Yes, we have it in blue." if "blue" in last else "はい、青もございます。サイズはどうなさいますか？"
            return httpx.Response(200, content=("data: %s\n\ndata: [DONE]\n\n" % json.dumps(
                {"choices": [{"delta": {"content": text}}]}, ensure_ascii=False)).encode())

        config = agent.Config.from_env(ENV)
        room, voice = FakeRoom(), FakeVoice()

        async def go():
            a = agent.Agent(room, voice, config,  # type: ignore[arg-type]
                            speech=Speech(config.speech, transport=httpx.MockTransport(speech_server)),
                            qwen=Qwen(config.qwen, transport=httpx.MockTransport(qwen_server)))
            await a._converse(tone(1), "guest-abc123")
            await a._converse(tone(1), "guest-abc123")
            await a.close()
            return a

        a = asyncio.run(go())
        self.assertEqual(voices, ["af_heart", "jf_alpha"])  # the short first sentence waits for the second
        self.assertEqual(a.language, "ja")
        languages = [body for topic, body in room.sent if topic == "agent.language"]
        self.assertEqual(languages, [{"language": "ja"}])
        final = [body for topic, body in room.sent if topic == "transcript" and body["final"] and "speaker" not in body]
        self.assertEqual(final[-1]["text"], "はい、青もございます。サイズはどうなさいますか？")
        self.assertEqual(final[-1]["language"], "ja")
        mine = [body for topic, body in room.sent if topic == "transcript" and body.get("speaker") == "guest-abc123"]
        self.assertEqual([m["language"] for m in mine], ["en", "ja"])


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "qwen-1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("qwen-1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})

    def test_guest_token(self):
        claims = decode_token(server.mint_guest_token(agent.AccessToken(SECRET), "qwen-1", "guest-abcdef")).claims
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_passcode(self):
        server.check_passcode(PASSCODE, PASSCODE)
        for wrong in ("", "correct horse", None, 42):
            with self.assertRaises(server.Refused) as e:
                server.check_passcode(wrong, PASSCODE)
            self.assertEqual(e.exception.status, 401)
        with self.assertRaises(server.Refused) as e:
            server.check_passcode("short", "short")
        self.assertEqual(e.exception.status, 503)


class FakeConversations:
    def __init__(self, limit=1):
        self.started, self.limit = [], limit

    def start(self):
        if len(self.started) >= self.limit:
            raise server.Refused(503, "Every agent is busy. Try again in a minute.")
        self.started.append(True)
        return "qwen-%d" % len(self.started)

    def active(self, room):
        return room == "qwen-1"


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

    def test_token(self):
        self.assertEqual(self.call("/api/token", {"passcode": "wrong"})[0], 401)
        status, body = self.call("/api/token", {"passcode": PASSCODE})
        self.assertEqual(status, 200)
        body = json.loads(body)
        self.assertEqual((body["room"], body["agent"], body["language"]), ("qwen-1", "agent", "en"))
        claims = decode_token(body["token"]).claims
        self.assertEqual((claims["room"], claims["sub"]), ("qwen-1", body["identity"]))
        self.assertEqual(len(self.conversations.started), 1)
        # Busy: the one agent is taken.
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE})[0], 503)
        # A new token for the same conversation, without a second agent.
        status, again = self.call("/api/token", {"passcode": PASSCODE, "room": "qwen-1", "identity": body["identity"]})
        self.assertEqual(status, 200)
        self.assertEqual(decode_token(json.loads(again)["token"]).claims["room"], "qwen-1")
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "qwen-9", "identity": body["identity"]})[0], 404)
        self.assertEqual(self.call("/api/token", {"passcode": PASSCODE, "room": "qwen-1", "identity": "agent"})[0], 404)

    def test_not_configured(self):
        handler = server.make_handler(PASSCODE, None, "Set OPENAI_CHAT_MODEL", None)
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
