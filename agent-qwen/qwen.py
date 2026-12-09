"""The language model: a Qwen model behind an OpenAI-compatible
/chat/completions, streamed and cut into sentences.

The same code reaches a hosted provider or a vLLM (or SGLang) server of your
own: only OPENAI_BASE_URL, OPENAI_API_KEY and OPENAI_CHAT_MODEL change.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional

import httpx

PROMPT = (
    "You are the voice assistant of a shop. Customers speak English, Japanese or Chinese. "
    "Always answer in the language of the customer's last message, in one to three short sentences. "
    "What you write is spoken: no lists, no markup, no emoji."
)


@dataclass(frozen=True)
class QwenConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None
    # Qwen3 models think before they answer unless told not to. vLLM and SGLang
    # take chat_template_kwargs; a server that refuses unknown fields needs false.
    disable_thinking: bool = True
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "QwenConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "QwenConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        flag = (env.get("QWEN_DISABLE_THINKING") or "true").lower()
        if flag not in ("true", "false"):
            raise ValueError("QWEN_DISABLE_THINKING must be true or false")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None,
                   disable_thinking=flag == "true", prompt=env.get("AGENT_PROMPT") or PROMPT)


class ThinkFilter:
    """Drops <think>...</think>, which some servers put into the content
    itself. The tags can be split across streamed pieces."""

    def __init__(self) -> None:
        self._inside = False
        self._held = ""

    def feed(self, text: str) -> str:
        text, self._held, out = self._held + text, "", ""
        while text:
            tag = "</think>" if self._inside else "<think>"
            at = text.find(tag)
            if at < 0:
                # Keep a possible beginning of the tag for the next piece.
                keep = next((n for n in range(len(tag) - 1, 0, -1) if text.endswith(tag[:n])), 0)
                if not self._inside:
                    out += text[: len(text) - keep]
                self._held = text[len(text) - keep:] if keep else ""
                return out
            if not self._inside:
                out += text[:at]
            text, self._inside = text[at + len(tag):], not self._inside
        return out


class Qwen:
    def __init__(self, config: QwenConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=60), transport=transport)

    def request(self, history: List[Dict[str, str]]) -> Dict[str, object]:
        body: Dict[str, object] = {
            "model": self.config.model,
            "messages": [{"role": "system", "content": self.config.prompt}] + history,
            "stream": True,
            "max_tokens": 300,
        }
        if self.config.disable_thinking:
            body["chat_template_kwargs"] = {"enable_thinking": False}
        return body

    async def chat(self, history: List[Dict[str, str]]) -> AsyncIterator[str]:
        """Pieces of the answer, without reasoning text."""
        think = ThinkFilter()
        async with self._http.stream("POST", "chat/completions", json=self.request(history)) as res:
            if res.status_code != 200:
                text = (await res.aread()).decode("utf-8", "replace")
                raise RuntimeError("%d %s" % (res.status_code, text[:200]))
            async for line in res.aiter_lines():
                if not line.startswith("data:"):
                    continue  # blank lines and ": keep-alive" comments
                data = line[5:].strip()
                if data == "[DONE]":
                    return
                choices = json.loads(data).get("choices") or []
                delta = (choices[0].get("delta") or {}) if choices else {}
                # Reasoning arrives in delta.reasoning_content on some servers: never spoken.
                piece = think.feed(delta.get("content") or "")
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
