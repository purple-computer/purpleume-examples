"""The agent's voice: OpenAI's speech endpoint (POST /audio/speech), read as a
stream of raw PCM, so the first sound can play before the sentence is done
and nothing has to be decoded.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import AsyncIterator, Dict, Optional

import httpx

RATE = 24000  # Hz: response_format "pcm" is 16-bit mono little-endian PCM at 24 kHz

# Models that take speaking instructions. tts-1 and tts-1-hd refuse the field.
NO_INSTRUCTIONS = ("tts-1", "tts-1-hd")


@dataclass(frozen=True)
class VoiceConfig:
    base_url: str
    model: str = "gpt-4o-mini-tts"
    voice: str = "alloy"
    instructions: str = ""  # how the agent speaks: calm, brisk, friendly...
    api_key: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "VoiceConfig(base_url=%r, model=%r, voice=%r)" % (self.base_url, self.model, self.voice)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "VoiceConfig":
        base_url = env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
        return cls(
            base_url=base_url.rstrip("/"),
            model=env.get("OPENAI_TTS_MODEL") or "gpt-4o-mini-tts",
            voice=env.get("OPENAI_TTS_VOICE") or "alloy",
            instructions=env.get("OPENAI_TTS_INSTRUCTIONS") or "",
            api_key=env.get("OPENAI_API_KEY") or None,
        )


class Voice:
    def __init__(self, config: VoiceConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=30), transport=transport)

    def request(self, text: str) -> Dict[str, str]:
        body = {"model": self.config.model, "voice": self.config.voice, "input": text, "response_format": "pcm"}
        if self.config.instructions and self.config.model not in NO_INSTRUCTIONS:
            body["instructions"] = self.config.instructions
        return body

    async def stream(self, text: str) -> AsyncIterator[bytes]:
        """The speech of ``text`` as 16-bit mono PCM at RATE, piece by piece as
        it arrives. Cancelling the reader closes the HTTP stream."""
        async with self._http.stream("POST", "audio/speech", json=self.request(text)) as res:
            if res.status_code != 200:
                body = (await res.aread()).decode("utf-8", "replace")
                raise RuntimeError("speech: %d %s" % (res.status_code, body[:200]))
            held = b""
            async for chunk in res.aiter_bytes():
                data = held + chunk
                cut = len(data) - len(data) % 2  # a sample can be split across two pieces
                held = data[cut:]
                if cut:
                    yield data[:cut]

    async def close(self) -> None:
        await self._http.aclose()
