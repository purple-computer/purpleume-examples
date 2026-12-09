"""Speech to text with Deepgram and text to speech with ElevenLabs, over their
HTTP APIs.

- Deepgram: each utterance is sent as one WAV file to POST /v1/listen
  (pre-recorded audio), which answers with the transcript.
- ElevenLabs: each sentence goes to POST /v1/text-to-speech/<voice>/stream
  with output_format=pcm_24000, which sends raw 16-bit PCM while it is being
  made, so the agent can start playing before the sentence is finished.
"""

from __future__ import annotations

import io
import wave
from dataclasses import dataclass
from typing import AsyncIterator, Dict, Optional

import httpx

DEEPGRAM = "https://api.deepgram.com"
ELEVENLABS = "https://api.elevenlabs.io"
REQUIRED = ("DEEPGRAM_API_KEY", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID")
RATES = (16000, 22050, 24000, 44100)  # PCM rates ElevenLabs sends


@dataclass(frozen=True)
class SpeechConfig:
    deepgram_key: str
    elevenlabs_key: str
    voice_id: str
    deepgram_model: str = "nova-3"
    elevenlabs_model: str = "eleven_flash_v2_5"
    language: Optional[str] = None  # for example "en" or "ja"; None: Deepgram's default
    deepgram_url: str = DEEPGRAM
    elevenlabs_url: str = ELEVENLABS

    def __repr__(self) -> str:  # keeps the keys out of logs
        return "SpeechConfig(deepgram_model=%r, elevenlabs_model=%r, voice_id=%r)" % (
            self.deepgram_model, self.elevenlabs_model, self.voice_id)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "SpeechConfig":
        missing = [name for name in REQUIRED if not env.get(name)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        urls = {}
        for name, default in (("DEEPGRAM_BASE_URL", DEEPGRAM), ("ELEVENLABS_BASE_URL", ELEVENLABS)):
            url = env.get(name) or default
            if not url.startswith(("https://", "http://")):
                raise ValueError(name + " must start with https:// or http://")
            urls[name] = url.rstrip("/")
        return cls(deepgram_key=env["DEEPGRAM_API_KEY"], elevenlabs_key=env["ELEVENLABS_API_KEY"],
                   voice_id=env["ELEVENLABS_VOICE_ID"], deepgram_model=env.get("DEEPGRAM_MODEL") or "nova-3",
                   elevenlabs_model=env.get("ELEVENLABS_MODEL_ID") or "eleven_flash_v2_5",
                   language=env.get("AGENT_LANGUAGE") or None,
                   deepgram_url=urls["DEEPGRAM_BASE_URL"], elevenlabs_url=urls["ELEVENLABS_BASE_URL"])


def to_wav(pcm: bytes, rate: int) -> bytes:
    """16-bit mono PCM as a WAV file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


class Speech:
    def __init__(self, config: SpeechConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        timeout = httpx.Timeout(10, read=30)
        self._deepgram = httpx.AsyncClient(base_url=config.deepgram_url + "/", timeout=timeout, transport=transport,
                                           headers={"authorization": "Token " + config.deepgram_key})
        self._elevenlabs = httpx.AsyncClient(base_url=config.elevenlabs_url + "/", timeout=timeout, transport=transport,
                                             headers={"xi-api-key": config.elevenlabs_key})

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        params = {"model": self.config.deepgram_model, "smart_format": "true"}
        if self.config.language:
            params["language"] = self.config.language
        res = await self._deepgram.post("v1/listen", params=params, content=to_wav(pcm, rate),
                                        headers={"content-type": "audio/wav"})
        if res.status_code != 200:
            raise RuntimeError("Deepgram %d %s" % (res.status_code, res.text[:200]))
        channels = res.json().get("results", {}).get("channels") or [{}]
        alternatives = channels[0].get("alternatives") or [{}]
        return str(alternatives[0].get("transcript", ""))

    async def speak(self, text: str, rate: int) -> AsyncIterator[bytes]:
        """The speech as 16-bit mono PCM at ``rate``, in pieces as ElevenLabs makes it."""
        if rate not in RATES:
            raise ValueError("ElevenLabs sends PCM at %s Hz" % ", ".join(map(str, RATES)))
        body: Dict[str, object] = {"text": text, "model_id": self.config.elevenlabs_model}
        if self.config.language:
            body["language_code"] = self.config.language
        async with self._elevenlabs.stream("POST", "v1/text-to-speech/%s/stream" % self.config.voice_id,
                                           params={"output_format": "pcm_%d" % rate}, json=body) as res:
            if res.status_code != 200:
                raise RuntimeError("ElevenLabs %d %s" % (res.status_code, (await res.aread())[:200].decode("utf-8", "replace")))
            odd = b""  # a sample can be split between two pieces
            async for piece in res.aiter_bytes():
                piece, odd = odd + piece, b""
                if len(piece) % 2:
                    piece, odd = piece[:-1], piece[-1:]
                if piece:
                    yield piece

    async def close(self) -> None:
        await self._deepgram.aclose()
        await self._elevenlabs.aclose()
