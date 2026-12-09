"""The language model: an open model on Groq through its OpenAI-compatible
/chat/completions, streamed and cut into sentences that can be spoken one by
one. Plain HTTP with httpx, which purpleume[rtc] installs already."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional

import httpx

log = logging.getLogger("groq")

PROMPT = (
    "You are the host of a spoken vocabulary quiz for learners of English, talking to a player in a call. "
    "Ask one short question at a time. When the player answers, say in one sentence whether it is right, "
    "then ask the next question. What you write is spoken: no lists, no markdown, no emoji."
)
RETRY_WITHIN = 5.0  # seconds: a rate-limited request is tried once more if Groq asks to wait less


def retry_after(res: httpx.Response) -> Optional[float]:
    """The wait Groq asks for on a 429, when it is short enough to retry."""
    try:
        wait = float(res.headers.get("retry-after", ""))
    except ValueError:
        return None
    return wait if 0 <= wait <= RETRY_WITHIN else None


@dataclass(frozen=True)
class GroqConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "GroqConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "GroqConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_API_KEY", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        prompt = env.get("AGENT_PROMPT") or PROMPT
        if env.get("AGENT_LANGUAGE"):
            prompt += " Answer in the language with the code %s." % env["AGENT_LANGUAGE"]
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env["OPENAI_API_KEY"], prompt=prompt)


class Groq:
    def __init__(self, config: GroqConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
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
        for attempt in (1, 2):
            async with self._http.stream("POST", "chat/completions", json=self.request(history)) as res:
                if res.status_code == 429 and attempt == 1 and (wait := retry_after(res)) is not None:
                    log.info("rate limited, trying again in %.1f seconds", wait)
                    await asyncio.sleep(wait)
                    continue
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
                return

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
