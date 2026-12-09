"""Speech to text over the OpenAI-style HTTP API: POST /audio/transcriptions
with a WAV file of one phrase. OpenAI's Whisper, Groq, a Speaches or
faster-whisper-server of your own: only OPENAI_BASE_URL, OPENAI_API_KEY and
OPENAI_STT_MODEL change.
"""

from __future__ import annotations

import io
import wave
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

import httpx

# Whisper-style servers report the language as a name in verbose_json
# ("japanese"), some as a code ("ja"). Captions carry the code.
NAMES = {"english": "en", "japanese": "ja", "chinese": "zh", "korean": "ko", "spanish": "es",
         "french": "fr", "german": "de", "portuguese": "pt"}


def language_code(reported: object) -> Optional[str]:
    if not isinstance(reported, str) or not reported.strip():
        return None
    name = reported.strip().lower()
    return NAMES.get(name) or (name.split("-")[0].split("_")[0] if len(name) <= 7 else None)


@dataclass(frozen=True)
class SpeechConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None
    language: Optional[str] = None  # None: the server detects it for each phrase

    def __repr__(self) -> str:  # keeps the key out of logs
        return "SpeechConfig(base_url=%r, model=%r, language=%r)" % (self.base_url, self.model, self.language)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "SpeechConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_STT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_STT_MODEL"],
                   api_key=env.get("OPENAI_API_KEY") or None,
                   language=(env.get("CAPTION_LANGUAGE") or "").strip().lower() or None)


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
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(30, connect=10), transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> Tuple[str, Optional[str]]:
        """The text and the language code of one phrase."""
        data = {"model": self.config.model, "response_format": "verbose_json"}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post("audio/transcriptions", data=data,
                                    files={"file": ("phrase.wav", to_wav(pcm, rate), "audio/wav")})
        if res.status_code != 200:
            raise RuntimeError("/audio/transcriptions: %d %s" % (res.status_code, res.text[:200]))
        body = res.json()
        text = str(body.get("text") or "").strip()
        return text, language_code(body.get("language")) or self.config.language

    async def close(self) -> None:
        await self._http.aclose()
