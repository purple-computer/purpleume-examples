"""Tests without network: python -m unittest (or pytest)."""

from __future__ import annotations

import array
import asyncio
import io
import json
import math
import unittest
import wave

import httpx
from purpleume import decode_token

import agent
import server
from llm import LLMConfig, OpenAICompatible, decode_audio, to_wav

# A made-up secret of the right shape. Tokens are signed locally, so no network is used.
SECRET = "_".join(["pum", "sk", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "a" * 43])


def tone(seconds: float, rate: int = 24000, level: int = 8000) -> bytes:
    n = int(seconds * rate)
    return array.array("h", (int(level * math.sin(2 * math.pi * 220 * i / rate)) for i in range(n))).tobytes()


def silence(seconds: float, rate: int = 24000) -> bytes:
    return bytes(int(seconds * rate) * 2)


def chunks(pcm: bytes, rate: int = 24000):
    size = int(rate * 0.02) * 2
    return [pcm[i : i + size] for i in range(0, len(pcm), size)]


class UtterancesTest(unittest.TestCase):
    def run_through(self, pcm: bytes):
        u = agent.Utterances(24000, 500)
        return [e for e in (u.feed(c) for c in chunks(pcm)) if e is not None]

    def test_one_utterance(self):
        events = self.run_through(silence(1) + tone(1.5) + silence(1.5))
        self.assertEqual(events[0], "start")
        self.assertEqual(len(events), 2)
        seconds = len(events[1]) / 2 / 24000
        self.assertGreater(seconds, 1.5)  # the speech and a little before and after
        self.assertLess(seconds, 2.3)

    def test_quiet_is_nothing(self):
        self.assertEqual(self.run_through(silence(3) + tone(3, level=100)), [])

    def test_click_ends_without_sound(self):
        self.assertEqual(self.run_through(tone(0.1) + silence(1.5)), ["start", b""])

    def test_long_speech_is_cut(self):
        events = self.run_through(tone(agent.Utterances.LONGEST + 1))
        self.assertEqual(events[0], "start")
        self.assertIsInstance(events[1], bytes)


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


class FakeTrack:
    class participant:
        identity = "guest-1"

    def __init__(self, pcm):
        self.pcm = pcm

    def stream(self, rate):
        track = self

        class Stream:
            def __init__(self):
                self.parts = iter(chunks(track.pcm, rate))

            def __aiter__(self):
                return self

            async def __anext__(self):
                for part in self.parts:
                    return type("Chunk", (), {"data": part})
                raise StopAsyncIteration

            def close(self):
                pass

        return Stream()


class EchoTest(unittest.TestCase):
    def test_two_sentences_with_a_pause_come_back_together(self):
        room, voice = FakeRoom(), FakeVoice()
        a = agent.Agent(room, voice, agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET}))  # type: ignore[arg-type]

        async def go():
            await a._listen(FakeTrack(tone(1) + silence(0.9) + tone(1) + silence(1)))
            await a._reply

        asyncio.run(go())
        self.assertEqual(len(voice.pushed), 1)
        self.assertGreater(len(voice.pushed[0]) / 2 / 24000, 2.0)  # both sentences
        states = [body["state"] for topic, body in room.sent if topic == "agent.state"]
        self.assertEqual(states[-2:], ["speaking", "listening"])


class ConfigTest(unittest.TestCase):
    def test_echo_needs_only_the_secret(self):
        c = agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET})
        self.assertEqual((c.mode, c.llm, c.level), ("echo", None, 500))

    def test_missing_secret(self):
        with self.assertRaisesRegex(ValueError, "PURPLEUME_API_SECRET"):
            agent.Config.from_env({})

    def test_incomplete_secret(self):
        with self.assertRaisesRegex(ValueError, "not a complete"):
            agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET[:-1]})

    def test_unknown_mode(self):
        with self.assertRaisesRegex(ValueError, "AGENT_MODE"):
            agent.Config.from_env({"PURPLEUME_API_SECRET": SECRET, "AGENT_MODE": "chat"})

    def test_llm_names_what_is_missing(self):
        env = {"PURPLEUME_API_SECRET": SECRET, "AGENT_MODE": "llm", "OPENAI_BASE_URL": "http://127.0.0.1:8000/v1"}
        with self.assertRaises(ValueError) as e:
            agent.Config.from_env(env)
        for name in ("OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE"):
            self.assertIn(name, str(e.exception))
        self.assertNotIn("OPENAI_BASE_URL", str(e.exception))

    def test_llm_complete(self):
        env = {
            "PURPLEUME_API_SECRET": SECRET, "AGENT_MODE": "llm", "OPENAI_BASE_URL": "https://example.com/v1/",
            "OPENAI_API_KEY": "secret-key", "OPENAI_STT_MODEL": "s", "OPENAI_CHAT_MODEL": "c",
            "OPENAI_TTS_MODEL": "t", "OPENAI_TTS_VOICE": "v",
        }
        c = agent.Config.from_env(env)
        assert c.llm is not None
        self.assertEqual(c.llm.base_url, "https://example.com/v1")
        self.assertNotIn("secret-key", repr(c.llm))

    def test_llm_url_scheme(self):
        with self.assertRaisesRegex(ValueError, "OPENAI_BASE_URL"):
            LLMConfig.from_env({k: "x" for k in ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE")})


class TokenTest(unittest.TestCase):
    def test_agent_token(self):
        claims = decode_token(agent.mint_token(agent.AccessToken(SECRET), "r1")).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), ("r1", "agent", "audio"))
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": True})
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_guest_token(self):
        identity, token = server.mint_guest_token(agent.AccessToken(SECRET))
        claims = decode_token(token).claims
        self.assertEqual((claims["room"], claims["sub"], claims["maxResolution"]), (server.ROOM, identity, "audio"))
        self.assertEqual(claims["exp"] - claims["iat"], 600)
        self.assertEqual(claims["grants"], {"publish": True, "subscribe": True, "sources": ["microphone"], "message": False})

    def test_only_this_computer(self):
        self.assertTrue(server.from_this_computer("127.0.0.1", {"Host": "localhost"}))
        self.assertTrue(server.from_this_computer("::1", {}))
        self.assertTrue(server.from_this_computer("::ffff:127.0.0.1", {}))
        self.assertFalse(server.from_this_computer("192.168.1.5", {}))
        self.assertFalse(server.from_this_computer("127.0.0.1", {"X-Forwarded-For": "203.0.113.9"}))
        self.assertFalse(server.from_this_computer("127.0.0.1", {"Via": "1.1 proxy"}))


class AudioTest(unittest.TestCase):
    def test_wav_round_trip(self):
        pcm = tone(0.5)
        with wave.open(io.BytesIO(to_wav(pcm, 24000))) as w:
            self.assertEqual((w.getnchannels(), w.getsampwidth(), w.getframerate()), (1, 2, 24000))
        self.assertAlmostEqual(len(decode_audio(to_wav(pcm, 24000), 24000)), len(pcm), delta=4800)

    def test_decode_resamples_stereo(self):
        out = io.BytesIO()
        with wave.open(out, "wb") as w:  # what a speech service might send
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(22050)
            w.writeframes(bytes(22050 * 4))  # one second
        pcm = decode_audio(out.getvalue(), 24000)
        self.assertAlmostEqual(len(pcm) / 2 / 24000, 1.0, delta=0.05)


class OpenAICompatibleTest(unittest.TestCase):
    """The three requests, against a made-up server."""

    def test_requests(self):
        seen = []

        def answer(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            if request.url.path == "/v1/audio/transcriptions":
                return httpx.Response(200, json={"text": "Hello there"})
            if request.url.path == "/v1/chat/completions":
                return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "Hi!"}}]})
            if request.url.path == "/v1/audio/speech":
                return httpx.Response(200, content=to_wav(tone(0.5, 22050), 22050))
            return httpx.Response(404)

        config = LLMConfig("http://127.0.0.1:9/v1", "stt", "chat", "tts", "voice", api_key="k", language="en")

        async def converse():
            client = OpenAICompatible(config, transport=httpx.MockTransport(answer))
            try:
                text = await client.transcribe(tone(1), 24000)
                reply = await client.chat([{"role": "user", "content": text}])
                return text, reply, await client.speak(reply, 24000)
            finally:
                await client.close()

        text, reply, pcm = asyncio.run(converse())
        self.assertEqual((text, reply), ("Hello there", "Hi!"))
        self.assertAlmostEqual(len(pcm) / 2 / 24000, 0.5, delta=0.05)
        self.assertTrue(all(r.headers["authorization"] == "Bearer k" for r in seen))
        self.assertIn(b'name="model"', seen[0].content)
        self.assertIn(b"audio/wav", seen[0].content)
        chat = json.loads(seen[1].content)
        self.assertEqual(chat["model"], "chat")
        self.assertEqual(chat["messages"][0]["role"], "system")
        speech = json.loads(seen[2].content)
        self.assertEqual((speech["model"], speech["voice"], speech["input"]), ("tts", "voice", "Hi!"))


if __name__ == "__main__":
    unittest.main()
