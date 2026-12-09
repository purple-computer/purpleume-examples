"""The language model: Ollama's /api/chat with streaming on, cut into sentences.

Ollama answers a streamed chat with one JSON object per line. The agent speaks
each sentence as soon as it is complete, so the first words play while the
model is still writing the rest.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional, Tuple

import httpx

PROMPT = (
    "You are a friendly voice assistant in a call. Answer in the language of the user, in one to three "
    "short sentences. What you write is spoken: no lists, no markup, no emoji."
)

MODEL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$")


@dataclass(frozen=True)
class OllamaConfig:
    url: str  # http://127.0.0.1:11434
    models: Tuple[str, ...]  # the ones a conversation may pick; the first is the default
    prompt: str = PROMPT

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "OllamaConfig":
        url = (env.get("OLLAMA_URL") or "http://127.0.0.1:11434").rstrip("/")
        if not url.startswith(("https://", "http://")):
            raise ValueError("OLLAMA_URL must start with https:// or http://")
        models = tuple(m.strip() for m in (env.get("OLLAMA_MODELS") or "").split(",") if m.strip())
        if not models:
            raise ValueError("Set OLLAMA_MODELS to the models a conversation may use, for example llama3.2:3b,qwen2.5:14b")
        bad = [m for m in models if not MODEL_NAME.match(m)]
        if bad:
            raise ValueError("OLLAMA_MODELS has a name Ollama would not accept: " + ", ".join(bad))
        return cls(url=url, models=models, prompt=env.get("AGENT_PROMPT") or PROMPT)

    def pick(self, wanted: Optional[str]) -> str:
        """The model of a conversation: one of OLLAMA_MODELS, never a name from the page as it is."""
        if not wanted:
            return self.models[0]
        if wanted not in self.models:
            raise ValueError("unknown model")
        return wanted


class OllamaError(Exception):
    pass


class Ollama:
    def __init__(self, url: str, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        # No read timeout per answer: a large model can take a while for the
        # first token. Closing the stream (an interruption) cancels the request.
        self._http = httpx.AsyncClient(base_url=url + "/", timeout=httpx.Timeout(10, read=120), transport=transport)

    async def chat(self, model: str, messages: List[Dict[str, str]]) -> AsyncIterator[str]:
        """Pieces of the answer as Ollama writes them."""
        body = {"model": model, "messages": messages, "stream": True, "keep_alive": "10m"}
        async with self._http.stream("POST", "api/chat", json=body) as res:
            if res.status_code != 200:
                text = (await res.aread()).decode("utf-8", "replace")
                raise OllamaError("%d %s" % (res.status_code, text[:200]))
            async for line in res.aiter_lines():
                if not line.strip():
                    continue
                chunk = json.loads(line)
                if chunk.get("error"):
                    raise OllamaError(str(chunk["error"]))
                # A thinking model sends message.thinking too; only content is spoken.
                piece = (chunk.get("message") or {}).get("content") or ""
                if piece:
                    yield piece
                if chunk.get("done"):
                    return

    async def close(self) -> None:
        await self._http.aclose()


SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=[。！？])")
SHORTEST = 12  # characters: "Yes." waits for what follows, so it is not spoken on its own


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
