"""An AI support agent that answers first and hands over to a person in the
same purpleUMe room.

    python support_agent.py <room> <customer identity>

It answers from the help articles in help.json. It escalates when the model
calls the escalate tool, when the customer asks for a person (in words, or
with the button on the page), when the topic is on the list of topics for a
person, or when it has failed to answer twice. Escalating puts the room in
the staff queue (server.py) with the transcript so far and a summary. When
a staff member joins, the agent goes quiet and stays to caption the
customer; when the call is over, the ticket is saved.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLMConfig, OpenAICompatible
from voice import CHUNK, RATE, Utterances, load_env_file, send

log = logging.getLogger("support")

IDENTITY = "ai-agent"
STAFF = "staff-"  # the start of every staff member's identity; only the server mints them
LEAVE_AFTER = 10.0  # seconds after the customer has left before the agent leaves
FAILURES = 2  # failed answers before the agent escalates

GREETING = "Hi, I'm the AI assistant of the support team. What can I help you with?"
PROMPT = (
    "You are the AI assistant of a support team, on a voice call with a customer. Answer only from the help "
    "articles below, in one to three short spoken sentences, in the customer's language; no lists, no "
    "markup. When the articles do not cover the question, or the customer is upset, call escalate. "
    "Never promise refunds or changes to the account.\n\nHelp articles:\n{articles}"
)
ESCALATE_TOOL = {
    "type": "function",
    "function": {
        "name": "escalate",
        "description": "Bring a person from the support team into this call.",
        "parameters": {
            "type": "object",
            "properties": {
                "reason": {"type": "string", "description": "Why a person is needed, one line."},
                "summary": {"type": "string", "description": "What the customer needs and what was tried, two or three sentences."},
            },
            "required": ["reason", "summary"],
        },
    },
}
# Checked in code, whatever the model says.
ASKS_FOR_PERSON = re.compile(r"\b(human|person|real agent|someone|representative)\b|担当者|人と話", re.I)
FOR_A_PERSON = re.compile(r"\b(refund|chargeback|cancel|cancellation|lawyer|complaint)\b|解約|返金", re.I)


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
    articles: str
    level: int = 500  # RMS of a 20 ms chunk (16-bit) above which it counts as speech

    @classmethod
    def from_env(cls, env: Dict[str, str], here: Path = Path(".")) -> "Config":
        """Raises ValueError with what is missing or wrong."""
        secret = env.get("PURPLEUME_API_SECRET", "")
        if not secret:
            raise ValueError("Set PURPLEUME_API_SECRET (see .env.example).")
        try:
            AccessToken(secret)
        except ValidationError:
            raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        try:
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        path = here / (env.get("HELP_ARTICLES_FILE") or "help.json")
        try:
            articles = json.loads(path.read_text(encoding="utf-8"))
            text = "\n\n".join("## %s\n%s" % (a["title"], a["text"]) for a in articles)
        except (OSError, ValueError, KeyError, TypeError) as e:
            raise ValueError("%s is not a list of {title, text}: %s" % (path, e)) from None
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), articles=text, level=level)


@dataclass(frozen=True)
class Escalation:
    room: str
    customer: str
    reason: str
    summary: str
    transcript: List[Tuple[str, str]]  # (who, what)


# The server's queue: called once per call when a person is needed.
Escalate = Callable[[Escalation], None]


def escalation(message: Dict[str, Any]) -> Optional[Dict[str, str]]:
    """The arguments of an escalate call in the model's message, checked; None when it called nothing."""
    for call in message.get("tool_calls") or []:
        fn = call.get("function") if isinstance(call, dict) else None
        if isinstance(fn, dict) and fn.get("name") == "escalate":
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except ValueError:
                args = {}
            args = args if isinstance(args, dict) else {}
            reason, summary = args.get("reason"), args.get("summary")
            return {"reason": (reason if isinstance(reason, str) else "").strip()[:200] or "the AI could not help",
                    "summary": (summary if isinstance(summary, str) else "").strip()[:600]}
    return None


class SupportAgent:
    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config, customer: str, escalate: Escalate,
                 llm: Optional[OpenAICompatible] = None) -> None:
        self.room, self.voice, self.config, self.customer, self.escalate = room, voice, config, customer, escalate
        self.llm = llm or OpenAICompatible(config.llm)
        self.state = "ai"  # ai, waiting (for a person), human (a person is in the call)
        self.staff: Optional[str] = None
        self.reason = ""
        self.summary = ""
        self.transcript: List[Tuple[str, str]] = [("AI", GREETING)]
        self._history: List[Dict[str, Any]] = [{"role": "assistant", "content": GREETING}]
        self._failures = 0
        self._reply: Optional[asyncio.Task[None]] = None
        self._segments = 0

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        self._reply = asyncio.create_task(self.say(GREETING))
        stream = track.stream(RATE)
        utterances = Utterances(RATE, self.config.level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not utterances.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from a muted microphone
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                if heard == "start" and self.state == "ai":
                    self._interrupt()
                elif isinstance(heard, bytes) and heard:
                    self._reply = asyncio.create_task(self.turn(heard))
        finally:
            stream.close()

    async def turn(self, heard: bytes) -> None:
        try:
            text = await self.llm.transcribe(heard, RATE)
        except Exception as e:
            log.error("not transcribed: %s", e)
            return
        if not text:
            return
        log.info("customer: %s", text)
        self.transcript.append(("Customer", text))
        await self._caption(text, self.customer)
        if self.state != "ai":
            return  # waiting for a person, or a person is talking: the AI only captions
        if ASKS_FOR_PERSON.search(text):
            return await self.hand_over("the customer asked for a person", text)
        if FOR_A_PERSON.search(text):
            return await self.hand_over("a topic for a person: " + FOR_A_PERSON.search(text).group(0), text)  # type: ignore[union-attr]
        self._history.append({"role": "user", "content": text})
        system = {"role": "system", "content": PROMPT.format(articles=self.config.articles)}
        try:
            answer = await self.llm.chat([system] + self._history[-20:], tools=[ESCALATE_TOOL])
        except asyncio.CancelledError:
            raise
        except Exception as e:
            self._failures += 1
            log.error("no answer (%d): %s", self._failures, e)
            if self._failures >= FAILURES:
                return await self.hand_over("the AI failed to answer twice", text)
            return await self.say("Sorry, I did not catch that. Could you say it again?")
        wanted = escalation(answer)
        if wanted is not None:
            return await self.hand_over(wanted["reason"], wanted["summary"])
        content = str(answer.get("content") or "").strip()
        if content:
            self._history.append({"role": "assistant", "content": content})
            await self.say(content)

    # purpleume:excerpt start
    async def hand_over(self, reason: str, summary: str) -> None:
        """Puts the call in the staff queue; the customer stays in this room."""
        if self.state != "ai":
            return
        self.state, self.reason, self.summary = "waiting", reason, summary
        log.info("escalating: %s", reason)
        self.escalate(Escalation(self.room.name, self.customer, reason, summary, list(self.transcript)))
        await send(self.room, json.dumps({"state": "waiting", "reason": reason}), "support.state")
        await self.say("I'm bringing in a person from our team. Please stay on the line; "
                       "they will see our conversation so far.")

    def on_event(self, event: rtc.Event) -> None:
        # Only the server mints staff- identities, and only when someone takes the call.
        if isinstance(event, rtc.ParticipantJoined) and event.participant.identity.startswith(STAFF):
            self.state, self.staff = "human", event.participant.name or event.participant.identity
            self._interrupt()  # the AI stops talking at once, and stays to caption
            asyncio.create_task(send(self.room, json.dumps({"state": "human", "name": self.staff}), "support.state"))

    def on_message(self, message: rtc.Message) -> None:
        if (message.topic == "support.human" and message.sender is not None
                and message.sender.identity == self.customer and self.state == "ai"):
            self._interrupt()
            self._reply = asyncio.create_task(self.hand_over("the customer pressed Talk to a person", ""))
    # purpleume:excerpt end

    def _interrupt(self) -> None:
        if self._reply is not None and not self._reply.done():
            self._reply.cancel()
        self.voice.clear()

    async def say(self, text: str) -> None:
        if self.state == "human":
            return
        log.info("ai: %s", text)
        self.transcript.append(("AI", text))
        await self._caption(text, None)
        try:
            speech = await self.llm.speak(text, RATE)
        except Exception as e:  # the caption is on the screen anyway
            log.error("not spoken: %s", e)
            return
        if self.state != "human":
            await self.voice.push(speech)
            await self.voice.drain()

    async def _caption(self, text: str, speaker: Optional[str]) -> None:
        self._segments += 1
        try:
            await rtc.send_transcript(self.room, text[:1000], segment=str(self._segments), final=True, speaker=speaker)
        except rtc.RTCError as e:
            log.info("caption not sent: %s", e.code)

    def ticket(self) -> Dict[str, object]:
        return {"room": self.room.name, "customer": self.customer, "state": self.state, "staff": self.staff,
                "reason": self.reason, "summary": self.summary, "transcript": self.transcript}

    async def close(self) -> None:
        if self._reply is not None:
            self._reply.cancel()
        await self.llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="AI assistant",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice call: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config, customer: str, escalate: Escalate,
              tickets: Optional[Path] = None) -> None:
    """Joins the support call and returns when the customer has left, when
    nobody came within a minute, or when the room has ended. The ticket is
    appended to ``tickets`` as one JSON line."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    agent: Optional[SupportAgent] = None
    tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if (isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack)
                and event.publication.source == "microphone" and event.track.participant.identity == customer):
            tracks.put_nowait(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)
        if agent is not None:
            agent.on_event(event)

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        if agent is not None:
            agent.on_message(message)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True,
                             on_event=on_event, on_message=on_message, get_token=mint)
    log.info("joined %s for %s", room_name, customer)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        agent = SupportAgent(room, voice, config, customer, escalate)
        listening: Optional["asyncio.Task[None]"] = None
        try:
            track = await asyncio.wait_for(tracks.get(), 60)
            listening = asyncio.create_task(agent.listen(track))
            gone = 0.0
            while room.state != "disconnected" and gone < LEAVE_AFTER:
                await asyncio.sleep(1)
                gone = gone + 1 if room.participant(customer) is None else 0.0
            if tickets is not None:
                with tickets.open("a", encoding="utf-8") as f:
                    f.write(json.dumps(agent.ticket(), ensure_ascii=False) + "\n")
        except asyncio.TimeoutError:
            log.info("the customer did not come")
        finally:
            if listening is not None:
                listening.cancel()
                await asyncio.gather(listening, return_exceptions=True)
            await agent.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    if len(sys.argv) < 3:
        sys.exit("python support_agent.py <room> <customer identity>")

    def show_only(e: Escalation) -> None:
        log.info("a person is needed in %s: %s (run server.py for the staff queue)", e.room, e.reason)

    asyncio.run(run(sys.argv[1], config, sys.argv[2], show_only))


if __name__ == "__main__":
    main()
