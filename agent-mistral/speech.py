"""Speech to text and text to speech over the OpenAI-style HTTP API.

Each utterance goes to Mistral's /v1/audio/transcriptions (a Voxtral model)
at OPENAI_BASE_URL, the same place as the answers. The answer is spoken by
/audio/speech at SPEECH_BASE_URL: a server such as Speaches on your machine,
or a hosted one. Empty: the same server as OPENAI_BASE_URL."""

from __future__ import annotations

import asyncio
import io
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional

import av
import httpx

REQUIRED = ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE")
URL_VARIABLES = ("OPENAI_BASE_URL", "SPEECH_BASE_URL")


@dataclass(frozen=True)
class SpeechConfig:
    stt_url: str
    tts_url: str
    stt_model: str
    tts_model: str
    tts_voice: str
    stt_key: Optional[str] = None
    tts_key: Optional[str] = None  # a local server may not need one
    language: Optional[str] = None  # of the speech, for example "en" or "ja"

    def __repr__(self) -> str:  # keeps the keys out of logs
        return "SpeechConfig(stt_url=%r, tts_url=%r, stt_model=%r, tts_model=%r, tts_voice=%r)" % (
            self.stt_url, self.tts_url, self.stt_model, self.tts_model, self.tts_voice)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "SpeechConfig":
        missing = [name for name in REQUIRED if not env.get(name)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        for name in URL_VARIABLES:
            if env.get(name) and not env[name].startswith(("https://", "http://")):
                raise ValueError(name + " must start with https:// or http://")
        stt_url, stt_key = env["OPENAI_BASE_URL"].rstrip("/"), env.get("OPENAI_API_KEY") or None
        # Without a SPEECH_BASE_URL of its own, the voice comes from the same server with the same key.
        if env.get("SPEECH_BASE_URL"):
            tts_url, tts_key = env["SPEECH_BASE_URL"].rstrip("/"), env.get("SPEECH_API_KEY") or None
        else:
            tts_url, tts_key = stt_url, stt_key
        return cls(stt_url=stt_url, tts_url=tts_url, stt_model=env["OPENAI_STT_MODEL"], tts_model=env["OPENAI_TTS_MODEL"],
                   tts_voice=env["OPENAI_TTS_VOICE"], stt_key=stt_key, tts_key=tts_key,
                   language=env.get("AGENT_LANGUAGE") or None)


def to_wav(pcm: bytes, rate: int) -> bytes:
    """16-bit mono PCM as a WAV file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def decode_audio(data: bytes, rate: int) -> bytes:
    """Any audio file that FFmpeg reads (WAV, MP3, ...) as 16-bit mono PCM at ``rate``."""
    out: List[bytes] = []
    resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
    with av.open(io.BytesIO(data), "r") as container:
        for frame in container.decode(audio=0):
            out.extend(bytes(f.planes[0])[: f.samples * 2] for f in resampler.resample(frame))
    out.extend(bytes(f.planes[0])[: f.samples * 2] for f in resampler.resample(None))
    return b"".join(out)


class Speech:
    def __init__(self, config: SpeechConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config

        def client(url: str, key: Optional[str]) -> httpx.AsyncClient:
            headers = {"authorization": "Bearer " + key} if key else {}
            return httpx.AsyncClient(base_url=url + "/", headers=headers, timeout=30, transport=transport)

        self._stt = client(config.stt_url, config.stt_key)
        self._tts = client(config.tts_url, config.tts_key)

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._stt.post("audio/transcriptions", data=data,
                                    files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")})
        res.raise_for_status()
        return str(res.json().get("text", ""))

    async def speak(self, text: str, rate: int) -> bytes:
        """The speech as 16-bit mono PCM at ``rate``."""
        res = await self._tts.post("audio/speech", json={"model": self.config.tts_model, "voice": self.config.tts_voice,
                                                          "input": text, "response_format": "wav"})
        res.raise_for_status()
        # Decoding takes a moment; the event loop must keep sending audio every 20 ms.
        return await asyncio.to_thread(decode_audio, res.content, rate)

    async def close(self) -> None:
        await self._stt.aclose()
        await self._tts.aclose()
