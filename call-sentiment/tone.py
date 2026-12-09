"""Speech to text and the tone of each customer turn, over OpenAI-compatible
HTTP APIs: /audio/transcriptions and /chat/completions.

The same code reaches a hosted provider or a server of your own (vLLM,
Ollama, Speaches): only the base URLs, keys and model names change.
"""

from __future__ import annotations

import io
import json
import re
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional

import httpx

PROMPT = (
    "You rate the tone of a customer in a support call. You get the last few lines of the call, "
    "each marked CUSTOMER or AGENT, and rate the customer's last line in its context. "
    'Answer with JSON only: {"label": "calm" | "frustrated" | "pleased", '
    '"score": a number from -1 (very unhappy) to 1 (very happy), "reason": at most 12 words}.'
)
LABELS = ("calm", "frustrated", "pleased")


@dataclass(frozen=True)
class ToneConfig:
    base_url: str
    chat_model: str
    stt_model: str
    api_key: Optional[str] = None
    speech_base_url: Optional[str] = None  # another server for /audio/transcriptions
    speech_api_key: Optional[str] = None
    language: Optional[str] = None  # sent to the speech model when set
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the keys out of logs
        return "ToneConfig(base_url=%r, chat_model=%r, stt_model=%r, speech_base_url=%r)" % (
            self.base_url, self.chat_model, self.stt_model, self.speech_base_url)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "ToneConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL", "OPENAI_STT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        for name in ("OPENAI_BASE_URL", "SPEECH_BASE_URL"):
            if env.get(name) and not env[name].startswith(("https://", "http://")):
                raise ValueError(name + " must start with https:// or http://")
        return cls(base_url=env["OPENAI_BASE_URL"].rstrip("/"), chat_model=env["OPENAI_CHAT_MODEL"],
                   stt_model=env["OPENAI_STT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None,
                   speech_base_url=(env.get("SPEECH_BASE_URL") or "").rstrip("/") or None,
                   speech_api_key=env.get("SPEECH_API_KEY") or None,
                   language=env.get("CALL_LANGUAGE") or None, prompt=env.get("TONE_PROMPT") or PROMPT)


@dataclass(frozen=True)
class Score:
    label: str
    score: float  # -1 to 1
    reason: str


def to_wav(pcm: bytes, rate: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def parse_score(text: str) -> Score:
    """The model's JSON, also when it is wrapped in a code fence or prose."""
    found = re.search(r"\{.*\}", text, re.S)
    if not found:
        raise ValueError("no JSON in the answer: %r" % text[:80])
    body = json.loads(found.group(0))
    label = str(body.get("label", "")).lower()
    if label not in LABELS:
        raise ValueError("unknown label %r" % label)
    score = max(-1.0, min(1.0, float(body.get("score", 0))))
    return Score(label, round(score, 2), str(body.get("reason", ""))[:120])


def bearer(key: Optional[str]) -> Dict[str, str]:
    return {"authorization": "Bearer " + key} if key else {}


class Tone:
    def __init__(self, config: ToneConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        timeout = httpx.Timeout(10, read=60)
        self._chat = httpx.AsyncClient(base_url=config.base_url + "/", headers=bearer(config.api_key),
                                       timeout=timeout, transport=transport)
        speech_key = config.speech_api_key if config.speech_base_url else config.api_key
        self._speech = httpx.AsyncClient(base_url=(config.speech_base_url or config.base_url) + "/",
                                         headers=bearer(speech_key), timeout=timeout, transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._speech.post("audio/transcriptions", data=data,
                                      files={"file": ("turn.wav", to_wav(pcm, rate), "audio/wav")})
        res.raise_for_status()
        return str(res.json().get("text", "")).strip()

    async def score(self, lines: List[str]) -> Score:
        """The tone of the last line, which is the customer's."""
        res = await self._chat.post("chat/completions", json={
            "model": self.config.chat_model,
            "messages": [{"role": "system", "content": self.config.prompt},
                         {"role": "user", "content": "\n".join(lines)}],
            "temperature": 0,
            "max_tokens": 100,
        })
        if res.status_code != 200:
            raise RuntimeError("%d %s" % (res.status_code, res.text[:200]))
        return parse_score(res.json()["choices"][0]["message"]["content"] or "")

    async def close(self) -> None:
        await self._chat.aclose()
        await self._speech.aclose()


class Trend:
    """The average of the last few customer scores, and an alert when it
    stays low."""

    def __init__(self, window: int = 3, alert_below: float = -0.4) -> None:
        self.window, self.alert_below = window, alert_below
        self.scores: List[float] = []

    def add(self, score: float) -> float:
        self.scores.append(score)
        recent = self.scores[-self.window:]
        return round(sum(recent) / len(recent), 2)

    @property
    def alert(self) -> bool:
        recent = self.scores[-self.window:]
        return len(recent) == self.window and sum(recent) / len(recent) <= self.alert_below
