"""The game master's mind: an OpenAI-compatible /chat/completions with one
tool, roll_dice. The model decides when a roll is needed; the dice are rolled
here, in this process, so the model can neither see the result in advance nor
change it. Every roll is reported to the table.
"""

from __future__ import annotations

import json
import random
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Dict, List, Optional

import httpx

SCENARIO = (
    "The Lantern Crypt. The players are treasure hunters who have just climbed down into an old crypt under a "
    "village chapel, looking for the lost silver lantern. A sleepy skeleton guard, a riddle door and a collapsing "
    "bridge stand between them and the lantern."
)

INTRO = (
    "Welcome, adventurers. Your lanterns flicker as you climb down into the old crypt under the chapel. "
    "Somewhere below lies the lost silver lantern. Ahead, a skeleton in rusty armour dozes by an iron gate. "
    "What do you do?"
)

PROMPT = (
    "You are the game master of a short tabletop adventure played by voice. Scenario: {scenario} "
    "Players speak in turns; each message says who said what, as 'Name: words'. "
    "Describe what happens in two to four short sentences, address players by name, and end with a question. "
    "When an action could fail, call roll_dice and narrate the result as rolled: 10 or more on a d20 succeeds. "
    "Never invent a roll. What you write is spoken: no lists, no markup, no emoji."
)

ROLL_DICE = {
    "type": "function",
    "function": {
        "name": "roll_dice",
        "description": "Roll dice for a player's action. The result is shown to every player.",
        "parameters": {
            "type": "object",
            "properties": {
                "player": {"type": "string", "description": "The name of the player who acts"},
                "sides": {"type": "integer", "enum": [4, 6, 8, 10, 12, 20]},
                "count": {"type": "integer", "minimum": 1, "maximum": 4},
                "reason": {"type": "string", "description": "What the roll is for, in a few words"},
            },
            "required": ["sides", "count", "reason"],
        },
    },
}


@dataclass(frozen=True)
class GameConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None
    scenario: str = SCENARIO

    def __repr__(self) -> str:  # keeps the key out of logs
        return "GameConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "GameConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None,
                   scenario=env.get("GAME_SCENARIO") or SCENARIO)


@dataclass(frozen=True)
class Roll:
    player: str
    reason: str
    sides: int
    rolls: List[int] = field(default_factory=list)

    @property
    def total(self) -> int:
        return sum(self.rolls)

    def message(self) -> Dict[str, Any]:
        return {"player": self.player, "reason": self.reason, "sides": self.sides, "rolls": self.rolls, "total": self.total}


def roll(arguments: Dict[str, Any], dice: random.Random) -> Roll:
    """Checks what the model asked for: it writes the arguments."""
    sides = arguments.get("sides")
    count = arguments.get("count", 1)
    if sides not in (4, 6, 8, 10, 12, 20):
        sides = 20
    if not isinstance(count, int) or not 1 <= count <= 4:
        count = 1
    player = str(arguments.get("player") or "")[:40]
    reason = str(arguments.get("reason") or "")[:80]
    return Roll(player, reason, sides, [dice.randint(1, sides) for _ in range(count)])


OnRoll = Callable[[Roll], Awaitable[None]]


class GameMaster:
    HISTORY = 30  # messages kept for the model
    TOOL_ROUNDS = 3  # rolls within one answer

    def __init__(self, config: GameConfig, transport: Optional[httpx.AsyncBaseTransport] = None,
                 dice: Optional[random.Random] = None) -> None:
        """``transport`` and ``dice`` are for tests."""
        self.config = config
        self.dice = dice or random.SystemRandom()
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=60), transport=transport)
        self.history: List[Dict[str, Any]] = [{"role": "assistant", "content": INTRO}]

    async def _complete(self, messages: List[Dict[str, Any]]) -> Dict[str, Any]:
        res = await self._http.post("chat/completions", json={
            "model": self.config.model, "messages": messages, "tools": [ROLL_DICE], "max_tokens": 400,
        })
        if res.status_code != 200:
            raise RuntimeError("%d %s" % (res.status_code, res.text[:200]))
        return dict(res.json()["choices"][0]["message"])

    async def narrate(self, turns: List[str], on_roll: OnRoll) -> str:
        """What the game master says after the players' ``turns`` ("Name: words")."""
        self.history.append({"role": "user", "content": "\n".join(turns)})
        system = {"role": "system", "content": PROMPT.format(scenario=self.config.scenario)}
        added: List[Dict[str, Any]] = []
        for _ in range(self.TOOL_ROUNDS + 1):
            message = await self._complete([system] + self.history[-self.HISTORY:] + added)
            calls = message.get("tool_calls") or []
            if not calls:
                text = str(message.get("content") or "").strip()
                if text:
                    self.history.extend(added + [{"role": "assistant", "content": text}])
                return text
            added.append({"role": "assistant", "content": message.get("content"), "tool_calls": calls})
            for call in calls:
                try:
                    arguments = json.loads(call["function"].get("arguments") or "{}")
                except ValueError:
                    arguments = {}
                result = roll(arguments if isinstance(arguments, dict) else {}, self.dice)
                await on_roll(result)
                added.append({"role": "tool", "tool_call_id": call.get("id", ""), "content": json.dumps(result.message())})
        raise RuntimeError("the model kept asking for rolls")

    async def close(self) -> None:
        await self._http.aclose()
