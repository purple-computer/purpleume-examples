"""Speech to text and text to speech over the OpenAI-style HTTP API
(/audio/transcriptions and /audio/speech). By default the same server and key
as the chat model; SPEECH_BASE_URL points at another one.
"""

from __future__ import annotations

import asyncio
import io
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional

import av
import httpx


@dataclass(frozen=True)
class SpeechConfig:
    base_url: str
    stt_model: str
    tts_model: str
    voice: str
    api_key: Optional[str] = None
    language: Optional[str] = None  # of the speech, "en" or "ja"; None: detected

    def __repr__(self) -> str:  # keeps the key out of logs
        return "SpeechConfig(base_url=%r, stt_model=%r, tts_model=%r, voice=%r)" % (
            self.base_url, self.stt_model, self.tts_model, self.voice)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "SpeechConfig":
        base_url = env.get("SPEECH_BASE_URL") or env.get("OPENAI_BASE_URL") or ""
        missing = [n for n in ("OPENAI_STT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE") if not env.get(n)]
        if not base_url:
            missing.insert(0, "OPENAI_BASE_URL")
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("SPEECH_BASE_URL must start with https:// or http://")
        # Without a SPEECH_BASE_URL of its own, the speech server is the chat server with its key.
        key = env.get("SPEECH_API_KEY") if env.get("SPEECH_BASE_URL") else env.get("OPENAI_API_KEY")
        return cls(base_url=base_url.rstrip("/"), stt_model=env["OPENAI_STT_MODEL"], tts_model=env["OPENAI_TTS_MODEL"],
                   voice=env["OPENAI_TTS_VOICE"], api_key=key or None,
                   language=(env.get("AGENT_LANGUAGE") or "").strip().lower() or None)


def to_wav(pcm: bytes, rate: int) -> bytes:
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
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(60, connect=10), transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post("audio/transcriptions", data=data,
                                    files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")})
        if res.status_code != 200:
            raise RuntimeError("/audio/transcriptions: %d %s" % (res.status_code, res.text[:200]))
        return str(res.json().get("text") or "").strip()

    async def speak(self, text: str, rate: int) -> bytes:
        res = await self._http.post("audio/speech", json={"model": self.config.tts_model, "voice": self.config.voice,
                                                          "input": text, "response_format": "wav"})
        if res.status_code != 200:
            raise RuntimeError("/audio/speech: %d %s" % (res.status_code, res.text[:200]))
        return await asyncio.to_thread(decode_audio, res.content, rate)

    async def close(self) -> None:
        await self._http.aclose()
