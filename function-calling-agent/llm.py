"""Speech to text, a chat completion with tools, and text to speech over the
OpenAI-style HTTP API that many providers and local servers offer
(/audio/transcriptions, /chat/completions with "tools", /audio/speech).

Only httpx (which purpleume[rtc] installs) and PyAV (which aiortc installs)
are used: no provider SDK.
"""

from __future__ import annotations

import asyncio
import io
import wave
from dataclasses import dataclass
from datetime import date
from typing import Any, Dict, List, Optional

import av
import httpx

PROMPT = (
    "You are the voice assistant of a furniture shop, on a call with a signed-in customer. "
    "Use the functions to look up orders and to book delivery appointments; never guess an order's status. "
    "Before booking, call book_slot, read the day and time back and ask for a yes; call confirm_booking only "
    "after the customer said yes. Answer in one to three short sentences. What you write is spoken: no lists, "
    "no markup, no emoji, dates as words."
)

REQUIRED = ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE")


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    stt_model: str
    chat_model: str
    tts_model: str
    tts_voice: str
    api_key: Optional[str] = None
    language: Optional[str] = None
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "LLMConfig(base_url=%r, chat_model=%r)" % (self.base_url, self.chat_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "LLMConfig":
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
            language=env.get("AGENT_LANGUAGE") or None,
            prompt=env.get("AGENT_PROMPT") or PROMPT,
        )


def to_wav(pcm: bytes, rate: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def decode_audio(data: bytes, rate: int) -> bytes:
    """Any audio file that FFmpeg reads as 16-bit mono PCM at ``rate``."""
    out: List[bytes] = []
    resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
    with av.open(io.BytesIO(data), "r") as container:
        for frame in container.decode(audio=0):
            out.extend(bytes(f.planes[0])[: f.samples * 2] for f in resampler.resample(frame))
    out.extend(bytes(f.planes[0])[: f.samples * 2] for f in resampler.resample(None))
    return b"".join(out)


class OpenAICompatible:
    def __init__(self, config: LLMConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers, timeout=60, transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post(
            "audio/transcriptions", data=data, files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")}
        )
        res.raise_for_status()
        return str(res.json().get("text", ""))

    async def chat(self, messages: List[Dict[str, Any]], tools: List[Dict[str, Any]]) -> Dict[str, Any]:
        """The assistant's message: content, or tool_calls to run."""
        # Without the date, the model cannot place "tomorrow" or guess the year.
        today = " Today is %s." % date.today().strftime("%A, %Y-%m-%d")
        res = await self._http.post("chat/completions", json={
            "model": self.config.chat_model,
            "messages": [{"role": "system", "content": self.config.prompt + today}] + messages,
            "tools": tools,
            "tool_choice": "auto",
            "parallel_tool_calls": False,  # one function at a time, in order
        })
        res.raise_for_status()
        return dict(res.json()["choices"][0]["message"])

    async def speak(self, text: str, rate: int) -> bytes:
        res = await self._http.post(
            "audio/speech",
            json={"model": self.config.tts_model, "voice": self.config.tts_voice, "input": text, "response_format": "wav"},
        )
        res.raise_for_status()
        return await asyncio.to_thread(decode_audio, res.content, rate)

    async def close(self) -> None:
        await self._http.aclose()
