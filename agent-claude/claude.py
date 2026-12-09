"""The language model: Claude through the Anthropic Python SDK (anthropic),
streamed and cut into sentences that can be spoken one by one."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional

from anthropic import AsyncAnthropic

log = logging.getLogger("claude")

DEFAULT_MODEL = "claude-sonnet-5-5"
PROMPT = (
    "You are the voice assistant of a shop, talking to a customer in a call. "
    "Answer in one to three short sentences. What you write is spoken: no lists, no markdown, no emoji, "
    "and numbers written the way they are read aloud. If you cannot help, say so and offer a callback from a person."
)
# Said when Claude declines to answer (stop_reason "refusal") and nothing was spoken yet.
DECLINED = "Sorry, I can't help with that one. Is there anything else?"


@dataclass(frozen=True)
class ClaudeConfig:
    api_key: str
    model: str = DEFAULT_MODEL
    base_url: Optional[str] = None  # None: the Anthropic API
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "ClaudeConfig(model=%r, base_url=%r)" % (self.model, self.base_url)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "ClaudeConfig":
        if not env.get("ANTHROPIC_API_KEY"):
            raise ValueError("Set ANTHROPIC_API_KEY (see .env.example).")
        base_url = env.get("ANTHROPIC_BASE_URL") or None
        if base_url and not base_url.startswith(("https://", "http://")):
            raise ValueError("ANTHROPIC_BASE_URL must start with https:// or http://")
        prompt = env.get("AGENT_PROMPT") or PROMPT
        if env.get("AGENT_LANGUAGE"):
            prompt += " Answer in the language with the code %s." % env["AGENT_LANGUAGE"]
        return cls(api_key=env["ANTHROPIC_API_KEY"], model=env.get("ANTHROPIC_MODEL") or DEFAULT_MODEL,
                   base_url=base_url, prompt=prompt)


def conversation(history: List[Dict[str, str]]) -> List[Dict[str, str]]:
    """The messages for the API: they begin with the customer. Two turns of
    the same role in a row (an answer that was interrupted before its first
    sentence) are fine: the API joins them."""
    start = next((i for i, m in enumerate(history) if m["role"] == "user"), len(history))
    return history[start:]


class Claude:
    def __init__(self, config: ClaudeConfig) -> None:
        self.config = config
        # 30 seconds without a byte ends the request; one retry on errors the SDK can retry.
        self._client = AsyncAnthropic(api_key=config.api_key, base_url=config.base_url, timeout=30.0, max_retries=1)

    async def chat(self, history: List[Dict[str, str]]) -> AsyncIterator[str]:
        """Pieces of Claude's answer as they are written."""
        said = False
        async with self._client.beta.messages.stream(
            model=self.config.model,
            max_tokens=2048,
            system=self.config.prompt,
            messages=conversation(history),  # type: ignore[arg-type]
            # A short spoken answer needs little thinking: low effort answers sooner.
            output_config={"effort": "low"},
            # If the model declines, the API answers with another model in the same request.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        ) as stream:
            async for text in stream.text_stream:
                said = said or bool(text.strip())
                yield text
            final = await stream.get_final_message()
        if final.stop_reason == "refusal":
            log.info("declined: %s", getattr(final.stop_details, "category", None))
            if not said:
                yield DECLINED
        elif final.stop_reason == "max_tokens":
            log.info("the answer reached max_tokens")

    async def close(self) -> None:
        await self._client.close()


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
