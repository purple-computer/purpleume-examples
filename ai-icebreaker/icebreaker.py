"""The icebreaker: a participant that sits in a pair's room, watches for long
silences from the audio levels alone, and sends a prompt both people see.

    python icebreaker.py <room> [interest ...]

server.py starts one for each pair it makes. It never publishes and never
turns speech into text: it only measures how loud the microphones are.
"""

from __future__ import annotations

import array
import asyncio
import json
import logging
import math
import os
import secrets
import sys
import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Sequence

from purpleume import AccessToken, Grants, ValidationError, rtc

import prompts

log = logging.getLogger("icebreaker")

IDENTITY = "icebreaker"
TOPIC = "icebreaker"  # prompt cards: {"id", "text"}
NEXT_TOPIC = "icebreaker.next"  # from the page: another prompt, now
VOTE_TOPIC = "icebreaker.vote"  # from the page: {"id", "up": true|false}
RATE = 16000  # Hz: enough to measure loudness
WAIT_FOR_PAIR = 60.0  # seconds to wait for both people before giving up
LEAVE_AFTER = 10.0  # seconds with fewer than two people before leaving


@dataclass(frozen=True)
class Config:
    api_secret: str
    silence: float = 8.0  # seconds of quiet on every microphone that count as a silence
    min_gap: float = 30.0  # seconds between two prompts the icebreaker starts itself
    max_prompts: int = 6  # per call, Next included
    level: int = 400  # RMS of a 20 ms chunk (16-bit) above which someone is talking
    votes_file: str = "votes.jsonl"
    llm: Optional[prompts.LLMConfig] = None

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "Config":
        secret = env.get("PURPLEUME_API_SECRET", "")
        if not secret:
            raise ValueError("Set PURPLEUME_API_SECRET in .env (see .env.example).")
        try:
            AccessToken(secret)
        except ValidationError:
            raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        mode = env.get("ICEBREAKER_MODE") or "list"
        if mode not in ("list", "llm"):
            raise ValueError("ICEBREAKER_MODE must be list or llm, not %r" % mode)

        def number(name: str, default: float, low: float, high: float) -> float:
            try:
                v = float(env.get(name) or default)
            except ValueError:
                raise ValueError("%s must be a number" % name) from None
            if not low <= v <= high:
                raise ValueError("%s must be between %g and %g" % (name, low, high))
            return v

        return cls(
            api_secret=secret,
            silence=number("ICEBREAKER_SILENCE", 8, 2, 120),
            min_gap=number("ICEBREAKER_MIN_GAP", 30, 5, 600),
            max_prompts=int(number("ICEBREAKER_MAX_PROMPTS", 6, 1, 50)),
            level=int(number("ICEBREAKER_LEVEL", 400, 1, 32767)),
            votes_file=env.get("ICEBREAKER_VOTES_FILE") or "votes.jsonl",
            llm=prompts.LLMConfig.from_env(env) if mode == "llm" else None,
        )


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Pacer:
    """Decides when a prompt goes out. ``now`` is a monotonic clock in seconds.

    The pair is silent when no microphone has been loud for ``silence``
    seconds. A muted microphone sends nothing, which counts as quiet."""

    NEXT_GAP = 3.0  # seconds between two prompts asked for with Next

    def __init__(self, config: Config, now: float) -> None:
        self.config = config
        self.last_sound = now
        self.hearing = False  # no sound has arrived yet: the media may still be connecting
        self.last_prompt: Optional[float] = None
        self.sent = 0

    def heard(self, pcm: bytes, now: float) -> None:
        if not self.hearing:  # silence is counted from the first sound that arrives
            self.hearing, self.last_sound = True, now
        if rms(pcm) >= self.config.level:
            self.last_sound = now

    def due(self, now: float) -> bool:
        """Whether a silence calls for a prompt now."""
        if not self.hearing or self.sent >= self.config.max_prompts or now - self.last_sound < self.config.silence:
            return False
        return self.last_prompt is None or now - self.last_prompt >= self.config.min_gap

    def may_next(self, now: float) -> bool:
        """Whether a Next from the page is answered."""
        return self.sent < self.config.max_prompts and (self.last_prompt is None or now - self.last_prompt >= self.NEXT_GAP)

    def sent_one(self, now: float) -> None:
        self.sent += 1
        self.last_prompt = now
        self.last_sound = now  # the next silence is counted from the card


@dataclass
class Call:
    """One pair's room, as the icebreaker sees it."""

    room: str
    interests: Sequence[str]
    config: Config
    pacer: Pacer
    used: List[str] = field(default_factory=list)
    clock: Callable[[], float] = time.monotonic

    def card(self, text: str) -> str:
        """The payload of a prompt card."""
        return json.dumps({"id": secrets.token_hex(4), "text": text}, ensure_ascii=False)

    def vote(self, payload: str, sender: str) -> Optional[Dict[str, object]]:
        """A thumbs-up or thumbs-down for one prompt, as a line for the votes file."""
        try:
            body = json.loads(payload)
        except ValueError:
            return None
        if not isinstance(body, dict) or not isinstance(body.get("up"), bool) or not isinstance(body.get("text"), str):
            return None
        if body["text"] not in self.used:  # only prompts this call sent
            return None
        return {"at": round(time.time()), "room": self.room, "from": sender, "prompt": body["text"], "up": body["up"]}


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Icebreaker",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        # Written out: a token without grants allows everything. The icebreaker
        # publishes nothing, hears the microphones and sends prompt cards.
        grants=Grants(publish=False, subscribe=True, sources=[], message=True),
    )


async def run(room_name: str, interests: Sequence[str], config: Config) -> None:
    """Joins the pair's room and returns when the pair has gone, or when
    nobody came within WAIT_FOR_PAIR seconds. The icebreaker counts as a
    participant: a pair's room holds three."""
    tokens = AccessToken(config.api_secret)
    generator = prompts.Generator(config.llm) if config.llm is not None else None
    call = Call(room_name, list(interests), config, Pacer(config, time.monotonic()))
    nexts: "asyncio.Queue[str]" = asyncio.Queue()
    listening: List["asyncio.Task[None]"] = []

    async def listen(track: rtc.RemoteAudioTrack) -> None:
        # Levels only: each 20 ms chunk is measured and dropped.
        stream = track.stream(RATE)
        try:
            async for chunk in stream:
                call.pacer.heard(chunk.data, call.clock())
        finally:
            stream.close()

    # purpleume:excerpt start
    async def mint() -> str:
        return mint_token(tokens, room_name)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        # Every microphone in the room, also of someone who joins later.
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            listening.append(asyncio.create_task(listen(event.track)))

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        # Next and the thumbs come from the pair's pages. The server fills in
        # the sender, so a message without one (your backend) is not a click.
        if message.sender is None or message.sender.identity == IDENTITY:
            return
        if message.topic == NEXT_TOPIC:
            log.info("%s: next from %s", room_name, message.sender.identity)
            nexts.put_nowait(message.sender.identity)
        elif message.topic == VOTE_TOPIC:
            line = call.vote(message.payload, message.sender.identity)
            if line is not None:
                with open(config.votes_file, "a", encoding="utf-8") as f:
                    f.write(json.dumps(line, ensure_ascii=False) + "\n")

    room = await rtc.connect(
        await mint(), subscribe="audio", messages=True, on_event=on_event, on_message=on_message, get_token=mint
    )

    async def send_prompt() -> None:
        text = await generator.prompt(call.interests, call.used) if generator else prompts.pick(call.interests, call.used)
        if text is None:
            return
        await room.send_message(call.card(text), topic=TOPIC)
        call.used.append(text)
        call.pacer.sent_one(call.clock())
        log.info("%s: prompt %d sent", room_name, call.pacer.sent)
    # purpleume:excerpt end

    log.info("joined %s, interests %s", room_name, ", ".join(interests) or "-")
    try:
        await watch(room, call, nexts, send_prompt)
    finally:
        for task in listening:
            task.cancel()
        await asyncio.gather(*listening, return_exceptions=True)
        if generator is not None:
            await generator.close()
        await room.close()
        log.info("left %s", room_name)


async def watch(room: rtc.Room, call: Call, nexts: "asyncio.Queue[str]", send_prompt: Callable[[], "asyncio.Future[None]"]) -> None:
    """Waits for the pair, then once a second sends a prompt when a silence
    calls for one, and answers Next. Returns when the pair has gone."""
    started = call.clock()
    while len(room.participants) < 2:
        if room.state == "disconnected" or call.clock() - started > WAIT_FOR_PAIR:
            return
        await asyncio.sleep(0.5)
    call.pacer.last_sound = call.clock()  # silence is counted once both are there
    apart = 0.0
    while room.state != "disconnected" and apart < LEAVE_AFTER:
        try:
            await asyncio.wait_for(nexts.get(), 1.0)
            if call.pacer.may_next(call.clock()):
                await safely(send_prompt())
        except asyncio.TimeoutError:
            pass
        if call.pacer.due(call.clock()):
            await safely(send_prompt())
        apart = apart + 1 if len(room.participants) < 2 else 0.0


async def safely(sending: "asyncio.Future[None]") -> None:
    try:
        await sending
    except rtc.RTCError as e:  # messages reconnecting, rate limited: the next silence tries again
        log.warning("prompt not sent: %s", e.code)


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
    if len(sys.argv) < 2:
        sys.exit("usage: python icebreaker.py <room> [interest ...]")
    asyncio.run(run(sys.argv[1], sys.argv[2:], config))


if __name__ == "__main__":
    main()
