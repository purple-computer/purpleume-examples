"""The language model: any server with the OpenAI-style /chat/completions
(OpenAI, a hosted open model, or vLLM or Ollama on your machine), streamed and
cut into sentences that can be spoken one by one. Plain HTTP with httpx,
which purpleume[rtc] installs already."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional

import httpx

PROMPT = (
    "You are a friendly voice assistant in a call. Answer in one to three short sentences. "
    "What you write is spoken: no lists, no markdown, no emoji."
)


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None  # a local server may not need one
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "LLMConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "LLMConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        prompt = env.get("AGENT_PROMPT") or PROMPT
        if env.get("AGENT_LANGUAGE"):
            prompt += " Answer in the language with the code %s." % env["AGENT_LANGUAGE"]
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"],
                   api_key=env.get("OPENAI_API_KEY") or None, prompt=prompt)


class LLM:
    def __init__(self, config: LLMConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=30), transport=transport)

    def request(self, history: List[Dict[str, str]]) -> Dict[str, object]:
        return {
            "model": self.config.model,
            "messages": [{"role": "system", "content": self.config.prompt}] + history,
            "stream": True,
            "max_tokens": 300,
        }

    async def chat(self, history: List[Dict[str, str]]) -> AsyncIterator[str]:
        """Pieces of the answer as they are written."""
        async with self._http.stream("POST", "chat/completions", json=self.request(history)) as res:
            if res.status_code != 200:
                text = (await res.aread()).decode("utf-8", "replace")
                raise RuntimeError("%d %s" % (res.status_code, text[:200]))
            async for line in res.aiter_lines():
                if not line.startswith("data:"):
                    continue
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
