"""The language model: Mistral's chat completions API (/v1/chat/completions
with stream: true), cut into sentences that can be spoken one by one. Plain
HTTP with httpx, which purpleume[rtc] installs already."""

from __future__ import annotations

import datetime
import json
import re
from dataclasses import dataclass
from typing import AsyncIterator, Callable, Dict, List, Optional

import httpx

PROMPT = (
    "Tu es l'assistante vocale d'un salon de coiffure, au téléphone avec un client. "
    "Réponds en une à trois phrases courtes, en français, ou en anglais si le client parle anglais. "
    "Ce que tu écris est lu à voix haute : pas de listes, pas de markdown, pas d'emoji, "
    "et les dates et les heures écrites comme on les dit. "
    "Avant de noter un rendez-vous, répète le jour et l'heure et demande la confirmation."
)


@dataclass(frozen=True)
class MistralConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "MistralConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "MistralConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_API_KEY", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env["OPENAI_API_KEY"],
                   prompt=env.get("AGENT_PROMPT") or PROMPT)


def today() -> str:
    """The date and time of this machine, for dates such as "mardi prochain"."""
    return datetime.datetime.now().astimezone().strftime("%Y-%m-%d %H:%M (%A, UTC%z)")


class Mistral:
    def __init__(self, config: MistralConfig, transport: Optional[httpx.AsyncBaseTransport] = None,
                 now: Callable[[], str] = today) -> None:
        """``transport`` and ``now`` are for tests."""
        self.config, self.now = config, now
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=30), transport=transport)

    def request(self, history: List[Dict[str, str]]) -> Dict[str, object]:
        # The date goes into every request: a booking by voice depends on it.
        system = self.config.prompt + " Nous sommes le " + self.now() + "."
        return {
            "model": self.config.model,
            "messages": [{"role": "system", "content": system}] + history,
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
                if isinstance(piece, str) and piece:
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
