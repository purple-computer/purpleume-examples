"""Where the prompts come from: your own list, or a language model behind an
OpenAI-style API (ICEBREAKER_MODE=llm). Either way a prompt passes the same
filter before it is sent to the pair.
"""

from __future__ import annotations

import random
import re
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional, Sequence

import httpx

# The interests people can pick on the page, and prompts for each. Add your own.
PROMPTS: Dict[str, List[str]] = {
    "travel": [
        "What is a place you went to once and would go back to tomorrow?",
        "Window seat or aisle seat, and why?",
        "What is the best thing you have eaten on a trip?",
    ],
    "music": [
        "Which song have you listened to most this month?",
        "What was the first concert you went to?",
        "Is there an album you know from start to finish?",
    ],
    "food": [
        "What do you cook when you want to impress someone?",
        "Which dish from your childhood would you like to eat again?",
        "Breakfast for dinner: yes or no?",
    ],
    "games": [
        "Which game have you put the most hours into?",
        "Board games or video games on a rainy evening?",
        "Which game would you like to play for the first time again?",
    ],
    "films": [
        "Which film have you seen more than three times?",
        "What is a series you would recommend to a stranger?",
        "Which film do you think is better than the book?",
    ],
    "sports": [
        "Which sport do you like to watch, and which do you like to play?",
        "Have you ever been to a match in a stadium? What was it like?",
        "If you could be very good at one sport overnight, which would it be?",
    ],
}

GENERAL = [
    "What made you smile this week?",
    "What is something you learned recently that surprised you?",
    "If you had a free afternoon tomorrow, what would you do with it?",
    "What is a small thing that makes a day better for you?",
    "Which app on your phone do you use the most?",
]

# Words a prompt must not contain. People who just met should not be asked
# about these; extend the list for your audience.
BANNED = (
    "religion", "politic", "election", "salary", "income", "weight", "age", "how old",
    "relationship", "dating", "ex ", "sex", "drug", "alcohol", "address", "where do you live",
    "look like", "appearance", "body",
)

MAX_LENGTH = 200  # characters on the card

PROMPT = (
    "Write one light, friendly question that two strangers in a video chat could both answer. "
    "One sentence, no more than 20 words, no emoji, no quotes. "
    "Do not ask about appearance, age, money, health, religion, politics, relationships or where someone lives."
)


_BANNED_RE = re.compile(r"\b(?:" + "|".join(re.escape(b) for b in BANNED) + ")")


def allowed(text: str) -> bool:
    """Whether a prompt may be sent: short enough, one line, no banned topic.
    Words are matched from their start: "age" catches "age" and "aged", not "language"."""
    return 0 < len(text) <= MAX_LENGTH and "\n" not in text and not _BANNED_RE.search(text.lower() + " ")


def clean(text: str) -> str:
    """One line, without the quotes and lists a model likes to add."""
    t = text.strip().splitlines()[0] if text.strip() else ""
    t = re.sub(r"^\s*(?:[-*\d.)]+\s*)", "", t)
    return t.strip().strip('"“”').strip()


def pick(interests: Sequence[str], used: Iterable[str], rng: Optional[random.Random] = None) -> Optional[str]:
    """A prompt for the shared interests that has not been used in this call,
    then a general one; None when every prompt has been used."""
    rng = rng or random.Random()
    seen = set(used)
    for pool in ([p for i in interests for p in PROMPTS.get(i, [])], GENERAL):
        left = [p for p in pool if p not in seen and allowed(p)]
        if left:
            return rng.choice(left)
    return None


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    chat_model: str
    api_key: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "LLMConfig(base_url=%r, chat_model=%r)" % (self.base_url, self.chat_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "LLMConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("ICEBREAKER_MODE=llm needs " + ", ".join(missing) + " (see .env.example).")
        if not env["OPENAI_BASE_URL"].startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(env["OPENAI_BASE_URL"].rstrip("/"), env["OPENAI_CHAT_MODEL"], env.get("OPENAI_API_KEY") or None)


class Generator:
    """Asks the model for a prompt from the shared interests. When the answer
    is refused by the filter or the request fails, it falls back to the list."""

    def __init__(self, config: LLMConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self.config = config
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers, timeout=20, transport=transport)

    async def prompt(self, interests: Sequence[str], used: Sequence[str]) -> Optional[str]:
        topics = ", ".join(interests) or "anything light"
        messages = [
            {"role": "system", "content": PROMPT},
            {"role": "user", "content": "Interests they share: %s. Already asked: %s" % (topics, " | ".join(used[-5:]) or "nothing")},
        ]
        try:
            res = await self._http.post("chat/completions", json={"model": self.config.chat_model, "messages": messages})
            res.raise_for_status()
            text = clean(str(res.json()["choices"][0]["message"]["content"] or ""))
        except (httpx.HTTPError, KeyError, IndexError, ValueError):
            text = ""
        if text and allowed(text) and text not in used:
            return text
        return pick(interests, used)

    async def close(self) -> None:
        await self._http.aclose()
