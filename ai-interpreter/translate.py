"""Translation with an OpenAI-compatible /chat/completions: one request per
utterance and target language, with the last lines of the conversation as
context so that short replies ("Yes, the second one") come out right.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Deque, Dict, Optional, Tuple

import httpx

# The languages a speaker can pick. Add a language here, and a voice for it
# in OPENAI_TTS_VOICES when your speech server needs one per language.
LANGUAGES: Dict[str, str] = {
    "en": "English",
    "ja": "Japanese",
    "zh": "Chinese (Mandarin, simplified characters)",
    "ko": "Korean",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "pt": "Portuguese",
}

PROMPT = (
    "You are an interpreter between people on a voice call. Translate the last line from {source} into {target}. "
    "Keep the speaker's meaning, tone and register; keep names, numbers and product names. "
    "Answer with the translation only: no quotes, no notes, no transliteration."
)


@dataclass(frozen=True)
class TranslateConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "TranslateConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "TranslateConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None)


class Translator:
    CONTEXT = 6  # earlier lines given as context

    def __init__(self, config: TranslateConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=30), transport=transport)
        self._lines: Deque[Tuple[str, str]] = deque(maxlen=self.CONTEXT)  # (name, words) as said

    def remember(self, name: str, said: str) -> None:
        self._lines.append((name, said))

    async def translate(self, said: str, source: str, target: str) -> str:
        context = "\n".join("%s: %s" % line for line in self._lines)
        user = ("Conversation so far:\n%s\n\nLast line:\n%s" % (context, said)) if context else said
        res = await self._http.post("chat/completions", json={
            "model": self.config.model,
            "messages": [
                {"role": "system", "content": PROMPT.format(source=LANGUAGES[source], target=LANGUAGES[target])},
                {"role": "user", "content": user},
            ],
            "temperature": 0.2,
            "max_tokens": 400,
        })
        if res.status_code != 200:
            raise RuntimeError("%d %s" % (res.status_code, res.text[:200]))
        return str(res.json()["choices"][0]["message"].get("content") or "").strip()

    async def close(self) -> None:
        await self._http.aclose()
