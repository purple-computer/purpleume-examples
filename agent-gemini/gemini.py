"""The language model: Gemini through the Gemini API
(models/<model>:streamGenerateContent with server-sent events), streamed and
cut into sentences that can be spoken one by one.

Plain HTTP with httpx, which purpleume[rtc] installs already."""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional

import httpx

log = logging.getLogger("gemini")

API = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_MODEL = "gemini-flash-latest"
PROMPT = (
    "You are the voice assistant of a travel agency, talking to a customer in a call. "
    "Answer in one to three short sentences. What you write is spoken: no lists, no markdown, no emoji, "
    "and prices and dates written the way they are read aloud."
)
# Said when Gemini blocks the answer (a safety block arrives without text) and nothing was spoken yet.
BLOCKED = "Sorry, I can't answer that one. Is there anything else I can help with?"
BLOCK_REASONS = {"SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"}


@dataclass(frozen=True)
class GeminiConfig:
    api_key: str
    model: str = DEFAULT_MODEL
    base_url: str = API
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "GeminiConfig(model=%r, base_url=%r)" % (self.model, self.base_url)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "GeminiConfig":
        if not env.get("GEMINI_API_KEY"):
            raise ValueError("Set GEMINI_API_KEY (see .env.example).")
        base_url = env.get("GEMINI_BASE_URL") or API
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("GEMINI_BASE_URL must start with https:// or http://")
        prompt = env.get("AGENT_PROMPT") or PROMPT
        if env.get("AGENT_LANGUAGE"):
            prompt += " Answer in the language with the code %s." % env["AGENT_LANGUAGE"]
        return cls(api_key=env["GEMINI_API_KEY"], model=env.get("GEMINI_MODEL") or DEFAULT_MODEL,
                   base_url=base_url.rstrip("/"), prompt=prompt)


def contents(history: List[Dict[str, str]]) -> List[Dict[str, object]]:
    """The conversation in the Gemini API's form: roles "user" and "model"."""
    return [{"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]} for m in history]


class Gemini:
    def __init__(self, config: GeminiConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        # The key goes in a header, never in the URL, so it stays out of access logs.
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers={"x-goog-api-key": config.api_key},
                                       timeout=httpx.Timeout(10, read=30), transport=transport)

    def request(self, history: List[Dict[str, str]]) -> Dict[str, object]:
        return {
            "systemInstruction": {"parts": [{"text": self.config.prompt}]},
            "contents": contents(history),
            "generationConfig": {"maxOutputTokens": 1024},
        }

    async def chat(self, history: List[Dict[str, str]]) -> AsyncIterator[str]:
        """Pieces of Gemini's answer as they are written."""
        said, blocked = False, None
        path = "models/%s:streamGenerateContent" % self.config.model
        async with self._http.stream("POST", path, params={"alt": "sse"}, json=self.request(history)) as res:
            if res.status_code != 200:
                text = (await res.aread()).decode("utf-8", "replace")
                raise RuntimeError("%d %s" % (res.status_code, text[:200]))
            async for line in res.aiter_lines():
                if not line.startswith("data:"):
                    continue
                chunk = json.loads(line[5:])
                blocked = (chunk.get("promptFeedback") or {}).get("blockReason") or blocked
                for candidate in chunk.get("candidates") or []:
                    if candidate.get("finishReason") in BLOCK_REASONS:
                        blocked = candidate["finishReason"]
                    for part in (candidate.get("content") or {}).get("parts") or []:
                        # Thought summaries (thought: true) are never spoken.
                        if part.get("text") and not part.get("thought"):
                            said = said or bool(part["text"].strip())
                            yield part["text"]
        if blocked:
            log.info("blocked: %s", blocked)
            if not said:
                yield BLOCKED

    async def close(self) -> None:
        await self._http.aclose()


SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=[。！？])")
SHORTEST = 12  # characters: a short sentence waits for the next one


def _join(a: str, b: str) -> str:
    return a + b if not a or a.endswith(("。", "！", "？")) else a + " " + b


async def sentences(pieces: AsyncIterator[str]) -> AsyncIterator[str]:
    """Joins streamed pieces and gives back whole sentences, the rest at the end."""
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
            # A short sentence waits for the next one, with the space that the split took away.
            buffer = _join(ready, buffer) if buffer else _join(ready, "")
    if buffer.strip():
        yield buffer.strip()
