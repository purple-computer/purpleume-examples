"""A voice agent in a purpleUMe room that calls your functions: it looks up
the customer's orders and books delivery appointments.

    python agent.py <room> <customer id>

It listens to one customer, turns each utterance into text, lets the language
model choose a function (shop.py), runs it for the customer the server signed
in, speaks the answer and sends a card to the page. server.py starts one for
every call of its page.
"""
from __future__ import annotations

import array
import asyncio
import json
import logging
import math
import os
import sys
from dataclasses import dataclass
from typing import Any, Awaitable, Dict, List, Optional, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLMConfig, OpenAICompatible
from shop import TOOLS, FunctionError, Functions, Shop

log = logging.getLogger("agent")

RATE = 24000  # Hz: what the agent hears and speaks, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "agent"
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves
HISTORY = 30  # messages of the conversation kept for the model
ROUNDS = 4  # function calls the model may chain for one utterance
FAILURES = 2  # failed calls of one function before a person takes over
HANDOFF = "I am bringing in a member of our staff. Please stay on the line."


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
    level: int = 500  # RMS of a 20 ms chunk (16-bit) above which it counts as speech

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "Config":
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
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), level=level)


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts 16-bit mono PCM into utterances by loudness. Feed it chunks of
    about 20 ms; it returns "start" when somebody begins to speak, the sound
    of the utterance when they have stopped, and None otherwise."""

    START = 3  # loud chunks in a row that begin an utterance
    END = 0.7  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 15.0  # seconds; a longer utterance is cut here

    def __init__(self, rate: int, level: int) -> None:
        self.rate, self.level = rate, level
        self._sound = bytearray()
        self._talking = False
        self._loud = 0
        self._quiet = 0.0
        self._spoken = 0.0

    @property
    def talking(self) -> bool:
        return self._talking

    def feed(self, pcm: bytes) -> Optional[Union[str, bytes]]:
        seconds = len(pcm) / 2 / self.rate
        loud = rms(pcm) >= self.level
        self._sound += pcm
        if not self._talking:
            self._loud = self._loud + 1 if loud else 0
            del self._sound[: max(0, len(self._sound) - int(self.BEFORE * self.rate) * 2)]
            if self._loud >= self.START:
                self._talking, self._quiet, self._spoken = True, 0.0, self._loud * seconds
                return "start"
            return None
        self._quiet = 0.0 if loud else self._quiet + seconds
        self._spoken += seconds if loud else 0.0
        if self._quiet < self.END and len(self._sound) < self.LONGEST * self.rate * 2:
            return None
        self._talking, self._loud = False, 0
        sound, spoken = bytes(self._sound), self._spoken
        self._sound.clear()
        if spoken < self.SHORTEST:
            return b""
        keep = len(sound) - int(max(0.0, self._quiet - 0.2) * self.rate) * 2
        return sound[: keep - keep % 2]


def recent(history: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The last messages, starting at a user message, so that no tool result
    is sent without the call it answers."""
    tail = history[-HISTORY:]
    while tail and tail[0]["role"] != "user":
        tail = tail[1:]
    return tail


def card(name: str, result: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """What the page shows next to the spoken answer."""
    if name == "lookup_order" and "order_id" in result:
        return {"kind": "order", **result}
    if name in ("book_slot", "confirm_booking") and "slot" in result:
        return {"kind": "booking", "slot": result["slot"], "status": result["status"]}
    if name == "list_slots":
        return {"kind": "slots", "slots": result.get("slots", [])}
    return None


class Agent:
    """Listens to one customer. Each utterance goes to the model with your
    functions; the model's calls run in shop.py for the signed-in customer."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config, functions: Functions,
                 llm: Optional[OpenAICompatible] = None) -> None:
        self.room, self.voice, self.config, self.functions = room, voice, config, functions
        self.tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()
        self.llm = llm or OpenAICompatible(config.llm)
        self.handed_off = False
        self._reply: Optional[asyncio.Task[None]] = None
        self._history: List[Dict[str, Any]] = []
        self._failures: Dict[str, int] = {}
        self._segments = 0

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        self.tracks.put_nowait(track)

    async def listen(self) -> None:
        while True:
            track = await self.tracks.get()
            if track.ended:
                continue
            log.info("listening to %s", track.participant.identity)
            await self._state("listening")
            await self._listen(track)

    async def _listen(self, track: rtc.RemoteAudioTrack) -> None:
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
                    pcm = silence * 5  # nothing arrives from somebody who is muted
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                if heard == "start":
                    await self._interrupt()
                elif isinstance(heard, bytes) and heard:
                    log.info("heard %.1f seconds", len(heard) / 2 / RATE)
                    self._reply = asyncio.create_task(self._answer(heard, track.participant.identity))
        finally:
            stream.close()

    async def _interrupt(self) -> None:
        if self._reply is not None and not self._reply.done():
            self._reply.cancel()  # stops the requests and the synthesis
            dropped = self.voice.clear()  # and drops what still waits to be sent
            log.info("interrupted, %.1f seconds not spoken", dropped)
        await self._state("listening")

    async def _answer(self, heard: bytes, speaker: str) -> None:
        try:
            await self._converse(heard, speaker)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # the conversation goes on
            log.error("no answer: %s", e)
        await self._state("listening")

    async def _converse(self, heard: bytes, speaker: str) -> None:
        if self.handed_off:
            return  # a person is taking over
        await self._state("thinking")
        text = (await self.llm.transcribe(heard, RATE)).strip()
        if not text:
            return
        await self._transcript(text, speaker)
        answer, cards = await self.respond(text)
        for c in cards:
            await self._send(self.room.send_message(json.dumps(c), topic="result"))
        if self.handed_off:
            await self._send(self.room.send_message(json.dumps({"reason": "agent"}), topic="handoff"))
        speech = await self.llm.speak(answer, RATE)
        await self._transcript(answer, None)
        await self._state("speaking")
        await self.voice.push(speech)
        await self.voice.drain()

    # purpleume:excerpt start
    async def respond(self, text: str) -> "tuple[str, List[Dict[str, Any]]]":
        """One utterance: the model answers, or calls functions first. Returns
        what to say and the cards for the page."""
        self.functions.turn += 1
        self._history.append({"role": "user", "content": text})
        cards: List[Dict[str, Any]] = []
        for _ in range(ROUNDS):
            message = await self.llm.chat(recent(self._history), TOOLS)
            calls = message.get("tool_calls") or []
            if not calls:
                answer = str(message.get("content") or "").strip()
                self._history.append({"role": "assistant", "content": answer})
                return answer, cards
            self._history.append({"role": "assistant", "content": message.get("content"), "tool_calls": calls})
            for call in calls:
                name = call["function"]["name"]
                try:
                    # The arguments are user input: shop.py checks them, and the
                    # customer always comes from the server, never from the model.
                    result = self.functions.call(name, json.loads(call["function"].get("arguments") or "{}"))
                    self._failures[name] = 0
                except (FunctionError, ValueError) as e:
                    result = {"error": getattr(e, "code", "invalid_arguments"), "message": str(e)}
                    self._failures[name] = self._failures.get(name, 0) + 1
                audit(self.room.name, self.functions.customer_id, name, call["function"].get("arguments"), result)
                if name == "transfer_to_person" or self._failures.get(name, 0) >= FAILURES:
                    self.handed_off = True
                c = card(name, result)
                if c is not None:
                    cards.append(c)
                self._history.append({"role": "tool", "tool_call_id": call["id"], "content": json.dumps(result)})
            if self.handed_off:
                return HANDOFF, cards
        self.handed_off = True  # the model kept calling functions
        return HANDOFF, cards
    # purpleume:excerpt end

    # What the agent is doing and what was said, as room messages with the
    # forms the SDK documents (topics agent.state and transcript).

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    def _next_segment(self) -> str:
        self._segments += 1
        return str(self._segments)

    async def _transcript(self, text: str, speaker: Optional[str], segment: Optional[str] = None, final: bool = True) -> None:
        await self._send(rtc.send_transcript(
            self.room, text[:1000], segment=segment or self._next_segment(), final=final, speaker=speaker))

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)

    async def close(self) -> None:
        if self._reply is not None:
            self._reply.cancel()
        await self.llm.close()


def audit(room: str, customer: str, name: str, arguments: object, result: Dict[str, Any]) -> None:
    """One JSON line per function call, for review. In your application, insert a row."""
    print(json.dumps({"room": room, "customer": customer, "function": name, "arguments": arguments, "result": result}), flush=True)


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Shop assistant",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config, functions: Functions) -> None:
    """Joins the room and returns when the agent has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    agent: Optional[Agent] = None
    early: List[rtc.RemoteAudioTrack] = []

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                (agent.offer if agent is not None else early.append)(event.track)
        elif isinstance(event, rtc.Disconnected):
            why = event.error.reason if event.error is not None and event.error.reason else None
            log.info("left %s: %s%s", room_name, event.reason, f" ({why})" if why else "")

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    log.info("joined %s for %s", room_name, functions.customer_id)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        agent = Agent(room, voice, config, functions)
        for track in early:
            agent.offer(track)
        listening = asyncio.create_task(agent.listen())
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            listening.cancel()
            await asyncio.gather(listening, return_exceptions=True)
            await agent.close()


def load_env_file(path: str = ".env") -> None:
    """Reads KEY=value lines into the environment; what is set already wins."""
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except FileNotFoundError:
        return
    for line in lines:
        key, sep, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if sep and key and not key.startswith("#"):
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            os.environ.setdefault(key, value)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    if len(sys.argv) != 3:
        sys.exit("python agent.py <room> <customer id>")
    asyncio.run(run(sys.argv[1], config, Functions(Shop(), sys.argv[2])))


if __name__ == "__main__":
    main()
