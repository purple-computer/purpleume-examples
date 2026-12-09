"""Speech to text with the language of each line, and translation, over the
OpenAI-style HTTP API: /audio/transcriptions with response_format
verbose_json, and /chat/completions. OpenAI itself, or any server with the
same API.

Only httpx (which purpleume[rtc] installs) is used: no provider SDK.
"""

from __future__ import annotations

import io
import wave
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

import httpx

# Whisper-style servers report the language as a name in verbose_json
# ("japanese"), some as a code ("ja"). The captioner uses the code.
NAMES = {
    "english": "en", "japanese": "ja", "spanish": "es", "french": "fr", "german": "de", "chinese": "zh",
    "mandarin": "zh", "korean": "ko", "portuguese": "pt", "italian": "it",
}
LANGUAGE_NAMES = {code: name.title() for name, code in NAMES.items() if name != "mandarin"}


def language_code(reported: object) -> Optional[str]:
    if not isinstance(reported, str) or not reported:
        return None
    name = reported.strip().lower()
    return NAMES.get(name) or (name.split("-")[0].split("_")[0] if len(name) <= 7 else None)


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    stt_model: str
    chat_model: str
    api_key: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "LLMConfig(base_url=%r, stt_model=%r, chat_model=%r)" % (self.base_url, self.stt_model, self.chat_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "LLMConfig":
        base_url = env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        if not env.get("OPENAI_API_KEY") and not env.get("OPENAI_BASE_URL"):
            raise ValueError("Set OPENAI_API_KEY (see .env.example).")
        return cls(
            base_url=base_url.rstrip("/"),
            # whisper-1 is the OpenAI model that returns the language with verbose_json.
            stt_model=env.get("OPENAI_STT_MODEL") or "whisper-1",
            chat_model=env.get("OPENAI_CHAT_MODEL") or "gpt-4o-mini",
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


class LLM:
    def __init__(self, config: LLMConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=60), transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> Tuple[str, Optional[str]]:
        """The text and the language code of one line. No language is sent:
        the model detects it, so each speaker can use their own."""
        res = await self._http.post(
            "audio/transcriptions",
            data={"model": self.config.stt_model, "response_format": "verbose_json"},
            files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")},
        )
        res.raise_for_status()
        body = res.json()
        return str(body.get("text", "")).strip(), language_code(body.get("language"))

    async def translate(self, text: str, language: str) -> str:
        name = LANGUAGE_NAMES.get(language, language)
        res = await self._http.post("chat/completions", json={
            "model": self.config.chat_model,
            "messages": [
                {"role": "system", "content": "You translate live captions of a call into %s. "
                 "Reply with the translation only, without quotes or notes." % name},
                {"role": "user", "content": text},
            ],
            "temperature": 0,
            "max_tokens": 300,
        })
        res.raise_for_status()
        return str(res.json()["choices"][0]["message"]["content"] or "").strip()

    async def close(self) -> None:
        await self._http.aclose()
