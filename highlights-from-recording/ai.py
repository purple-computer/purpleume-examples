"""Speech to text with times, and a chat model, over the OpenAI-style HTTP API:
POST /audio/transcriptions (verbose_json, segments) and POST /chat/completions.
OpenAI, another provider, or a server of your own: only the base URL, the
key and the model names change.
"""

from __future__ import annotations

import io
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional

import httpx


@dataclass(frozen=True)
class AIConfig:
    base_url: str
    stt_model: str
    chat_model: str
    api_key: Optional[str] = None
    language: Optional[str] = None  # of the speech, "en" or "ja"; None: detected
    json_object: bool = True  # response_format json_object; false for a server that refuses it

    def __repr__(self) -> str:  # keeps the key out of logs
        return "AIConfig(base_url=%r, stt_model=%r, chat_model=%r)" % (self.base_url, self.stt_model, self.chat_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "AIConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), stt_model=env["OPENAI_STT_MODEL"], chat_model=env["OPENAI_CHAT_MODEL"],
                   api_key=env.get("OPENAI_API_KEY") or None,
                   language=(env.get("HIGHLIGHTS_LANGUAGE") or "").strip().lower() or None,
                   json_object=(env.get("HIGHLIGHTS_JSON_MODE") or "true").lower() != "false")


@dataclass(frozen=True)
class Segment:
    start: float  # seconds into the audio that was sent
    end: float
    text: str


def to_wav(pcm: bytes, rate: int) -> bytes:
    """16-bit mono PCM as a WAV file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


class AI:
    def __init__(self, config: AIConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(300, connect=10), transport=transport)

    async def segments(self, pcm: bytes, rate: int) -> List[Segment]:
        """The speech in ``pcm`` as segments with their times. A server that
        answers without segments gives one segment for the whole piece."""
        data = {"model": self.config.stt_model, "response_format": "verbose_json", "timestamp_granularities[]": "segment"}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post("audio/transcriptions", data=data,
                                    files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")})
        if res.status_code != 200:
            raise RuntimeError("/audio/transcriptions: %d %s" % (res.status_code, res.text[:200]))
        body = res.json()
        out = []
        for s in body.get("segments") or []:
            text = str(s.get("text") or "").strip()
            if text and isinstance(s.get("start"), (int, float)) and isinstance(s.get("end"), (int, float)):
                out.append(Segment(float(s["start"]), max(float(s["end"]), float(s["start"])), text))
        if not out and str(body.get("text") or "").strip():
            out.append(Segment(0.0, len(pcm) / 2 / rate, str(body["text"]).strip()))
        return out

    async def chat(self, system: str, user: str) -> str:
        body: Dict[str, object] = {
            "model": self.config.chat_model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        }
        if self.config.json_object:
            body["response_format"] = {"type": "json_object"}
        res = await self._http.post("chat/completions", json=body)
        if res.status_code != 200:
            raise RuntimeError("/chat/completions: %d %s" % (res.status_code, res.text[:200]))
        choices = res.json().get("choices") or []
        text = ((choices[0].get("message") or {}).get("content") or "") if choices else ""
        if not text.strip():
            raise RuntimeError("/chat/completions: an empty answer")
        return text.strip()

    async def close(self) -> None:
        await self._http.aclose()
