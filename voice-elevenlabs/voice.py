"""The agent's voice: an ElevenLabs voice, streamed as raw PCM from
POST /v1/text-to-speech/<voice_id>/stream?output_format=pcm_24000, so the
first sound can play before the phrase is done and nothing has to be decoded.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import AsyncIterator, Dict, Optional

import httpx

RATE = 24000  # Hz: output_format pcm_24000 is 16-bit mono little-endian PCM at 24 kHz
OUTPUT_FORMAT = "pcm_24000"


def _fraction(env: Dict[str, str], name: str, default: float) -> float:
    try:
        value = float(env.get(name) or default)
    except ValueError:
        raise ValueError("%s must be a number between 0 and 1" % name) from None
    if not 0.0 <= value <= 1.0:
        raise ValueError("%s must be a number between 0 and 1" % name)
    return value


@dataclass(frozen=True)
class VoiceConfig:
    api_key: str
    voice_id: str
    model: str = "eleven_flash_v2_5"
    # Lower stability is more expressive, higher is steadier; similarity is how
    # closely the voice keeps to the original recording.
    stability: float = 0.5
    similarity: float = 0.75
    base_url: str = "https://api.elevenlabs.io"

    def __repr__(self) -> str:  # keeps the key out of logs
        return "VoiceConfig(voice_id=%r, model=%r, stability=%r, similarity=%r)" % (
            self.voice_id, self.model, self.stability, self.similarity)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "VoiceConfig":
        missing = [n for n in ("ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env.get("ELEVENLABS_BASE_URL") or "https://api.elevenlabs.io"
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("ELEVENLABS_BASE_URL must start with https:// or http://")
        return cls(
            api_key=env["ELEVENLABS_API_KEY"],
            voice_id=env["ELEVENLABS_VOICE_ID"],
            model=env.get("ELEVENLABS_MODEL") or "eleven_flash_v2_5",
            stability=_fraction(env, "ELEVENLABS_STABILITY", 0.5),
            similarity=_fraction(env, "ELEVENLABS_SIMILARITY", 0.75),
            base_url=base_url.rstrip("/"),
        )


class Voice:
    def __init__(self, config: VoiceConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers={"xi-api-key": config.api_key},
                                       timeout=httpx.Timeout(10, read=30), transport=transport)

    def request(self, text: str, previous: str = "") -> Dict[str, object]:
        body: Dict[str, object] = {
            "text": text,
            "model_id": self.config.model,
            "voice_settings": {"stability": self.config.stability, "similarity_boost": self.config.similarity},
        }
        if previous:
            body["previous_text"] = previous  # keeps the intonation of the answer connected
        return body

    async def stream(self, text: str, previous: str = "") -> AsyncIterator[bytes]:
        """The speech of ``text`` as 16-bit mono PCM at RATE, piece by piece as
        it arrives. Cancelling the reader closes the HTTP stream."""
        path = "v1/text-to-speech/%s/stream" % self.config.voice_id
        async with self._http.stream("POST", path, params={"output_format": OUTPUT_FORMAT},
                                     json=self.request(text, previous)) as res:
            if res.status_code != 200:
                body = (await res.aread()).decode("utf-8", "replace")
                raise RuntimeError("ElevenLabs: %d %s" % (res.status_code, body[:200]))
            held = b""
            async for chunk in res.aiter_bytes():
                data = held + chunk
                cut = len(data) - len(data) % 2  # a sample can be split across two pieces
                held = data[cut:]
                if cut:
                    yield data[:cut]

    async def close(self) -> None:
        await self._http.aclose()
