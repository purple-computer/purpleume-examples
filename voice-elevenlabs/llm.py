"""What the agent hears and what it answers, over the OpenAI-style HTTP API:
/audio/transcriptions for speech to text and /chat/completions, streamed, for
the answer. OpenAI itself, or any server with the same API.

Only httpx (which purpleume[rtc] installs) is used: no provider SDK.
"""

from __future__ import annotations

import io
import json
import re
import wave
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional

import httpx

PROMPT = (
    "You are a friendly voice assistant in a call. Answer in the language of the user, in one to three "
    "short sentences. What you write is spoken: no lists, no markup, no emoji."
)


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    stt_model: str
    chat_model: str
    api_key: Optional[str] = None
    language: Optional[str] = None  # of the speech, for example "en" or "ja"
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "LLMConfig(base_url=%r, stt_model=%r, chat_model=%r)" % (self.base_url, self.stt_model, self.chat_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "LLMConfig":
        """Raises ValueError that names every missing variable."""
        base_url = env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(
            base_url=base_url.rstrip("/"),
            stt_model=env.get("OPENAI_STT_MODEL") or "gpt-4o-mini-transcribe",
            chat_model=env.get("OPENAI_CHAT_MODEL") or "gpt-4o-mini",
            api_key=env.get("OPENAI_API_KEY") or None,
            language=env.get("AGENT_LANGUAGE") or None,
            prompt=env.get("AGENT_PROMPT") or PROMPT,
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

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post("audio/transcriptions", data=data,
                                    files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")})
        res.raise_for_status()
        return str(res.json().get("text", ""))

    async def chat(self, history: List[Dict[str, str]]) -> AsyncIterator[str]:
        """Pieces of the answer as the model writes them."""
        body = {
            "model": self.config.chat_model,
            "messages": [{"role": "system", "content": self.config.prompt}] + history,
            "stream": True,
            "max_tokens": 300,
        }
        async with self._http.stream("POST", "chat/completions", json=body) as res:
            if res.status_code != 200:
                text = (await res.aread()).decode("utf-8", "replace")
                raise RuntimeError("chat: %d %s" % (res.status_code, text[:200]))
            async for line in res.aiter_lines():
                if not line.startswith("data:"):
                    continue  # blank lines and ": keep-alive" comments
                data = line[5:].strip()
                if data == "[DONE]":
                    return
                choices = json.loads(data).get("choices") or []
                piece = ((choices[0].get("delta") or {}).get("content") or "") if choices else ""
                if piece:
                    yield piece

    async def close(self) -> None:
        await self._http.aclose()


SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=[。！？])")
SHORTEST = 12  # characters: a short sentence waits for the next one, so it does not sound cut off


def _join(a: str, b: str) -> str:
    return a + b if not a or a.endswith(("。", "！", "？")) else a + " " + b


async def sentences(pieces: AsyncIterator[str]) -> AsyncIterator[str]:
    """Joins streamed pieces and gives back whole sentences, the rest at the end.
    A number such as 3.5 stays whole: a sentence ends at a mark followed by a space."""
    buffer = ""
    async for piece in pieces:
        buffer += piece
        parts = SENTENCE_END.split(buffer)
        if len(parts) < 2:
            continue
        ready, buffer = "", parts[-1]
        for part in parts[:-1]:
            ready = _join(ready, part)
            if len(ready) >= SHORTEST:
                yield ready.strip()
                ready = ""
        if ready:
            buffer = _join(ready, buffer) if buffer else ready
    if buffer.strip():
        yield buffer.strip()
