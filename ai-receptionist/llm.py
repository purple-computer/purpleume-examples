"""Speech to text, chat completions and text to speech over the OpenAI-style
HTTP API that many providers and local servers offer (/audio/transcriptions,
/chat/completions, /audio/speech). The same variables as python-voice-agent.

Only httpx (which purpleume[rtc] installs) and PyAV (which aiortc installs)
are used: no provider SDK.
"""

from __future__ import annotations

import asyncio
import io
import wave
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import av
import httpx

REQUIRED = ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE")


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    stt_model: str
    chat_model: str
    tts_model: str
    tts_voice: str
    api_key: Optional[str] = None  # a local server may not need one

    def __repr__(self) -> str:  # keeps the key out of logs
        return "LLMConfig(base_url=%r, stt_model=%r, chat_model=%r, tts_model=%r, tts_voice=%r)" % (
            self.base_url, self.stt_model, self.chat_model, self.tts_model, self.tts_voice,
        )

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "LLMConfig":
        """Raises ValueError that names every missing variable."""
        missing = [name for name in REQUIRED if not env.get(name)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(
            base_url=base_url.rstrip("/"),
            stt_model=env["OPENAI_STT_MODEL"],
            chat_model=env["OPENAI_CHAT_MODEL"],
            tts_model=env["OPENAI_TTS_MODEL"],
            tts_voice=env["OPENAI_TTS_VOICE"],
            api_key=env.get("OPENAI_API_KEY") or None,
        )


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


class OpenAICompatible:
    """Everything that is said in the room goes to OPENAI_BASE_URL."""

    def __init__(self, config: LLMConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers, timeout=60, transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        res = await self._http.post(
            "audio/transcriptions", data=data, files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")}
        )
        res.raise_for_status()
        return str(res.json().get("text", "")).strip()

    async def chat(self, messages: List[Dict[str, Any]], tools: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        """The model's message: ``content``, and ``tool_calls`` when it called a tool."""
        body: Dict[str, Any] = {"model": self.config.chat_model, "messages": messages}
        if tools:
            body["tools"] = tools
        res = await self._http.post("chat/completions", json=body)
        res.raise_for_status()
        message = res.json()["choices"][0]["message"]
        return message if isinstance(message, dict) else {}

    async def speak(self, text: str, rate: int) -> bytes:
        """The speech as 16-bit mono PCM at ``rate``."""
        res = await self._http.post("audio/speech", json={"model": self.config.tts_model, "voice": self.config.tts_voice,
                                                           "input": text, "response_format": "wav"})
        res.raise_for_status()
        # Decoding takes a moment; the event loop must keep sending audio every 20 ms.
        return await asyncio.to_thread(decode_audio, res.content, rate)

    async def close(self) -> None:
        await self._http.aclose()
