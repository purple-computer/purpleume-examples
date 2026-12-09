"""The LangChain side: a chat model behind an OpenAI-compatible
/chat/completions, two tools, and the conversation of one room.

Replace the tools with calls to your own backend. Each tool is a plain
function with a docstring: LangChain turns it into the tool's description
for the model.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from langchain.agents import create_agent
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langchain_core.tools import tool
from langchain_openai import ChatOpenAI

log = logging.getLogger("brain")

PROMPT = (
    "You are the voice assistant of a small online shop, taking part in a call. Use the tools to answer "
    "questions about orders and opening hours; never guess an order's status. Answer in the language of the "
    "question, in one to three short sentences. What you write is spoken: no lists, no markup, no emoji."
)
HISTORY = 20  # messages of the conversation kept for the model

# Made-up data for the tools. In your application these are calls to your backend.
ORDERS = {
    "A1001": "shipped on December 8 with tracking number 7741, arriving December 10",
    "A1002": "paid and being packed; it ships tomorrow",
}
HOURS = {"weekdays": "9:00 to 18:00", "saturday": "10:00 to 16:00", "sunday": "closed"}


@tool
def lookup_order(order_id: str) -> str:
    """Look up the status of an order by its number, for example A1001."""
    status = ORDERS.get(order_id.strip().upper())
    return "Order %s: %s." % (order_id.upper(), status) if status else "There is no order %s." % order_id


@tool
def opening_hours(day: str) -> str:
    """The shop's support hours for a day: weekdays, saturday or sunday."""
    key = day.strip().lower()
    key = "weekdays" if key not in HOURS else key
    return "Support on %s: %s (Japan time)." % (key, HOURS[key])


TOOLS = [lookup_order, opening_hours]


@dataclass(frozen=True)
class BrainConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "BrainConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "BrainConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"],
                   api_key=env.get("OPENAI_API_KEY") or None, prompt=env.get("AGENT_PROMPT") or PROMPT)


class Brain:
    """One conversation: what people said and what the agent answered, with
    the tool calls in between, kept for follow-up questions."""

    def __init__(self, config: BrainConfig, tools: Optional[List[Any]] = None) -> None:
        model = ChatOpenAI(model=config.model, base_url=config.base_url, api_key=config.api_key or "none",
                           timeout=60, max_retries=1)
        self.agent = create_agent(model, tools if tools is not None else TOOLS, system_prompt=config.prompt)
        self.history: List[BaseMessage] = []

    async def answer(self, text: str, speaker: str) -> str:
        """The agent's answer to what ``speaker`` said. The tools run inside
        ainvoke(): the model asks for them, LangChain calls them and sends the
        results back, until the model answers in words."""
        log.info("%s: %s", speaker, text[:120])
        messages = self.history + [HumanMessage(content=text)]
        result = await self.agent.ainvoke({"messages": messages})
        new = result["messages"][len(messages) - 1:]
        for m in new:
            if isinstance(m, ToolMessage):
                log.info("tool %s: %s", m.name, str(m.content)[:120])
        reply = next((m for m in reversed(result["messages"]) if isinstance(m, AIMessage) and m.content), None)
        text_out = _text(reply.content) if reply is not None else ""
        self.history = _trim(result["messages"])
        return text_out


def _text(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    return " ".join(p.get("text", "") for p in content if isinstance(p, dict)).strip()


def _trim(messages: List[BaseMessage]) -> List[BaseMessage]:
    """The last HISTORY messages, starting at a question, so a tool result is
    never kept without the call that asked for it."""
    kept = messages[-HISTORY:]
    while kept and not isinstance(kept[0], HumanMessage):
        kept = kept[1:]
    return kept
