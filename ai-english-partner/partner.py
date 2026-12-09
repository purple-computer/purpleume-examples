"""The conversation partner: one request to an OpenAI-compatible
/chat/completions per turn. The model answers as a friendly partner at the
learner's level and adds one short tip about what the learner just said; the
answer is spoken, the tip is shown on the page only.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import httpx

LEVELS: Dict[str, Dict[str, object]] = {
    # speed: how fast the partner speaks (the speed field of /audio/speech)
    "beginner": {"speed": 0.85, "style": "Use short, common words and one idea per sentence. Speak slowly and clearly."},
    "intermediate": {"speed": 1.0, "style": "Use everyday English at a natural pace, with an idiom now and then."},
    "advanced": {"speed": 1.1, "style": "Talk like a native speaker: natural idioms, longer sentences, a little humour."},
}

TOPICS: Dict[str, str] = {
    # The partner opens the conversation with this question.
    "free": "Hi! I'm your English partner. What did you do today?",
    "travel": "Hi! Let's talk about travel. Where is the last place you visited?",
    "food": "Hi! Let's talk about food. What did you have for dinner yesterday?",
    "work": "Hi! Let's talk about work. What do you do, and what do you like about it?",
}

PROMPT = (
    "You are a friendly English conversation partner on a voice call with a learner whose level is {level}. "
    "Topic: {topic}. {style} "
    "Keep the conversation going: react to what they said in one or two sentences, then ask one question. "
    "Never lecture in the reply. If the learner made a mistake, put one short correction in \"tip\" "
    "(quote what they said and the better way to say it); otherwise make \"tip\" an empty string. "
    "Answer with a JSON object only: {{\"reply\": \"...\", \"tip\": \"...\"}}. "
    "The reply is spoken: no lists, no markup, no emoji."
)


@dataclass(frozen=True)
class PartnerConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "PartnerConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "PartnerConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None)


@dataclass(frozen=True)
class Practice:
    """What the learner picked on the page; the server checks both values."""

    level: str = "intermediate"
    topic: str = "free"

    def __post_init__(self) -> None:
        if self.level not in LEVELS:
            raise ValueError("level must be one of " + ", ".join(LEVELS))
        if self.topic not in TOPICS:
            raise ValueError("topic must be one of " + ", ".join(TOPICS))

    @property
    def speed(self) -> float:
        return float(LEVELS[self.level]["speed"])  # type: ignore[arg-type]

    @property
    def opening(self) -> str:
        return TOPICS[self.topic]

    def prompt(self) -> str:
        return PROMPT.format(level=self.level, topic=self.topic, style=LEVELS[self.level]["style"])


FENCE = re.compile(r"^```(?:json)?\s*|\s*```$")


def parse_answer(content: str) -> Tuple[str, str]:
    """(reply, tip). A model that ignores the JSON instruction still gets its
    text spoken, without a tip."""
    text = FENCE.sub("", content.strip())
    try:
        body = json.loads(text)
    except ValueError:
        return text, ""
    if not isinstance(body, dict):
        return text, ""
    reply, tip = body.get("reply"), body.get("tip")
    return (reply.strip() if isinstance(reply, str) else ""), (tip.strip() if isinstance(tip, str) else "")


class Partner:
    HISTORY = 20  # messages kept for the model

    def __init__(self, config: PartnerConfig, practice: Practice, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config, self.practice = config, practice
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=60), transport=transport)
        # The opening question is part of the conversation the model sees.
        self.history: List[Dict[str, str]] = [{"role": "assistant", "content": practice.opening}]

    async def answer(self, said: str) -> Tuple[str, str]:
        """The spoken reply and the tip about what the learner said."""
        self.history.append({"role": "user", "content": said})
        res = await self._http.post("chat/completions", json={
            "model": self.config.model,
            "messages": [{"role": "system", "content": self.practice.prompt()}] + self.history[-self.HISTORY:],
            "max_tokens": 300,
        })
        if res.status_code != 200:
            raise RuntimeError("%d %s" % (res.status_code, res.text[:200]))
        reply, tip = parse_answer(str(res.json()["choices"][0]["message"].get("content") or ""))
        if reply:
            # Only the reply goes back into the conversation: the tips are for the page.
            self.history.append({"role": "assistant", "content": reply})
        return reply, tip

    async def close(self) -> None:
        await self._http.aclose()
