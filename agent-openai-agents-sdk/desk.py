"""The agents, built with the OpenAI Agents SDK: a front desk that may look
up orders and hand the caller to a billing agent, and the billing agent with a
lookup of its own. Nothing here knows about rooms or sound: Desk.reply takes
the caller's words and returns the words to speak.

The model is reached through any OpenAI-compatible /chat/completions
(OpenAIChatCompletionsModel), so OPENAI_BASE_URL can be OpenAI or a server of
your own. Replace ORDERS and the tools with calls to your own systems.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from agents import (
    Agent,
    HandoffOutputItem,
    ModelSettings,
    OpenAIChatCompletionsModel,
    RunConfig,
    Runner,
    ToolCallItem,
    function_tool,
)
from openai import AsyncOpenAI

log = logging.getLogger("desk")

SPOKEN = "What you write is spoken: one to three short sentences, no lists, no markup, no emoji."

# Made-up data for the tools.
ORDERS: Dict[str, Dict[str, str]] = {
    "1001": {"status": "shipped on Monday and arrives on Thursday", "invoice": "$42.00, paid by card"},
    "1002": {"status": "being packed and leaves tomorrow", "invoice": "$18.50, not paid yet"},
}


@function_tool
def order_status(order_number: str) -> str:
    """Where an order is.

    Args:
        order_number: The order number the caller said, digits only.
    """
    order = ORDERS.get("".join(c for c in order_number if c.isdigit()))
    return "Order %s is %s." % (order_number, order["status"]) if order else "There is no order %s." % order_number


@function_tool
def opening_hours() -> str:
    """When the shop's phone line and store are open."""
    return "Monday to Friday, 9 am to 6 pm Pacific time."


@function_tool
def invoice(order_number: str) -> str:
    """The invoice of an order: the amount and whether it is paid.

    Args:
        order_number: The order number the caller said, digits only.
    """
    order = ORDERS.get("".join(c for c in order_number if c.isdigit()))
    return "The invoice of order %s is %s." % (order_number, order["invoice"]) if order else "There is no order %s." % order_number


def build_agents(model: OpenAIChatCompletionsModel, max_tokens: int = 300) -> Agent[Any]:
    """The front desk, which starts every call."""
    settings = ModelSettings(max_tokens=max_tokens)
    billing: Agent[Any] = Agent(
        name="Billing",
        handoff_description="Invoices, payments and refunds.",
        instructions="You handle invoices, payments and refunds of a small shop on a phone call. "
        "Look up the invoice before you answer about an order. " + SPOKEN,
        tools=[invoice],
        model=model,
        model_settings=settings,
    )
    desk: Agent[Any] = Agent(
        name="Front desk",
        instructions="You answer the phone of a small shop. Look up orders and opening hours with your tools. "
        "Hand the caller to Billing for anything about invoices, payments or refunds. " + SPOKEN,
        tools=[order_status, opening_hours],
        handoffs=[billing],
        model=model,
        model_settings=settings,
    )
    billing.handoffs = [desk]  # back to the front desk for everything else
    return desk


@dataclass(frozen=True)
class DeskConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None
    timeout: float = 30.0  # seconds for one whole run, tools and hand-offs included

    def __repr__(self) -> str:  # keeps the key out of logs
        return "DeskConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "DeskConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None)


TURNS = 10  # turns of the caller kept for the model


def keep_last_turns(items: List[Any], turns: int) -> List[Any]:
    """Cuts the history at a message of the caller, so that a tool call and
    its result always stay together."""
    starts = [i for i, item in enumerate(items) if isinstance(item, dict) and item.get("role") == "user"]
    return items[starts[-turns]:] if len(starts) > turns else items


class Desk:
    """One conversation. Keeps what was said and which agent has the caller,
    so the next turn starts where the last one ended (after a hand-off, with
    Billing)."""

    def __init__(self, config: DeskConfig) -> None:
        # A server without keys still needs a non-empty string here.
        self._client = AsyncOpenAI(base_url=config.base_url, api_key=config.api_key or "unused", timeout=config.timeout, max_retries=1)
        self.config = config
        self.current: Agent[Any] = build_agents(OpenAIChatCompletionsModel(model=config.model, openai_client=self._client))
        self._history: List[Any] = []

    async def reply(self, text: str) -> Tuple[str, str]:
        """The answer to the caller's words, and the name of the agent that gave it."""
        run = Runner.run(
            self.current,
            self._history + [{"role": "user", "content": text}],
            max_turns=6,  # tool calls and hand-offs within one answer
            # Traces would go to OpenAI's dashboard; turn them on in RunConfig when you want them.
            run_config=RunConfig(tracing_disabled=True),
        )
        result = await asyncio.wait_for(run, self.config.timeout)
        for item in result.new_items:
            if isinstance(item, ToolCallItem):
                log.info("tool call: %s", getattr(item.raw_item, "name", "?"))
            elif isinstance(item, HandoffOutputItem):
                log.info("handed from %s to %s", item.source_agent.name, item.target_agent.name)
        self._history = keep_last_turns(result.to_input_list(), TURNS)
        self.current = result.last_agent
        return str(result.final_output or ""), result.last_agent.name

    async def close(self) -> None:
        await self._client.close()
