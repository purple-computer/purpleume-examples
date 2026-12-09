"""A voice agent in a purpleUMe room: it listens to one participant and talks back.

    python agent.py [room]

AGENT_MODE=echo (the default) says back what it heard. AGENT_MODE=llm turns the
speech into text, asks a language model for an answer and speaks it (llm.py).
server.py starts this agent for its web page; run this file on its own to send
the agent into a room of your own application.
"""

from __future__ import annotations

import array
import asyncio
import logging
import math
import os
import sys
from dataclasses import dataclass
from typing import Awaitable, Dict, List, Optional, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLMConfig, OpenAICompatible

log = logging.getLogger("agent")

RATE = 24000  # Hz: what the agent hears and speaks, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "agent"
LEAVE_AFTER = 20.0  # seconds alone in the room before the agent leaves
ECHO_DELAY = 0.5  # seconds between the end of what was heard and the echo
HISTORY = 20  # messages of the conversation kept for the language model


@dataclass(frozen=True)
class Config:
    api_secret: str
    mode: str = "echo"
    listen_to: Optional[str] = None  # identity; None: whoever has a microphone first
    level: int = 500  # RMS of a 20 ms chunk (16-bit) above which it counts as speech
    llm: Optional[LLMConfig] = None

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "Config":
        """Raises ValueError with what is missing or wrong."""
        secret = env.get("PURPLEUME_API_SECRET", "")
        if not secret:
            raise ValueError("Set PURPLEUME_API_SECRET in .env (see .env.example).")
        try:
            AccessToken(secret)
        except ValidationError:
            raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        mode = env.get("AGENT_MODE", "echo") or "echo"
        if mode not in ("echo", "llm"):
            raise ValueError("AGENT_MODE must be echo or llm, not %r" % mode)
        try:
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        return cls(
            api_secret=secret,
            mode=mode,
            listen_to=env.get("AGENT_LISTEN_TO") or None,
            level=level,
            llm=LLMConfig.from_env(env) if mode == "llm" else None,
        )


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts 16-bit mono PCM into utterances by loudness: a voice activity
    detector of the simplest kind. Feed it chunks of about 20 ms; it returns
    "start" when somebody begins to speak, the sound of the utterance when they
    have stopped, and None otherwise."""

    START = 3  # loud chunks in a row that begin an utterance
    END = 0.7  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 15.0  # seconds; a longer utterance is cut here

    def __init__(self, rate: int, level: int) -> None:
        self.rate, self.level = rate, level
        self._sound = bytearray()
        self._talking = False
        self._loud = 0  # chunks in a row
        self._quiet = 0.0  # seconds in a row, while talking
        self._spoken = 0.0  # seconds of loud chunks in this utterance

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
            return b""  # a click or a cough: it ends what began, but there is nothing to answer
        keep = len(sound) - int(max(0.0, self._quiet - 0.2) * self.rate) * 2  # most of the trailing quiet
        return sound[: keep - keep % 2]


class Agent:
    """Listens to one participant at a time and answers each utterance. When
    the participant speaks again before the answer, the agent waits and answers
    both together; when they speak while the agent does, it stops."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config) -> None:
        self.room, self.voice, self.config = room, voice, config
        self.tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()
        self._reply: Optional[asyncio.Task[None]] = None
        self._llm = OpenAICompatible(config.llm) if config.llm is not None else None
        self._history: List[Dict[str, str]] = []
        self._unanswered = b""  # what was heard since the agent last began to speak
        self._segments = 0

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        """A microphone track of somebody. The agent listens to it when it is
        free, and to the next one when that has ended."""
        if self.config.listen_to in (None, track.participant.identity):
            self.tracks.put_nowait(track)

    async def listen(self) -> None:
        while True:
            track = await self.tracks.get()
            if track.ended:
                continue
            who = track.participant.identity
            log.info("listening to %s", who)
            self._unanswered = b""
            await self._state("listening")
            await self._listen(track)
            log.info("%s has stopped sending sound", who)

    async def _listen(self, track: rtc.RemoteAudioTrack) -> None:
        stream = track.stream(RATE)
        utterances = Utterances(RATE, self.config.level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                try:
                    # Nothing arrives from somebody who is muted: end the utterance by the clock.
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not utterances.talking:
                        continue
                    pcm = silence * 5
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                if heard == "start":
                    await self._interrupt()
                elif isinstance(heard, bytes) and heard:
                    log.info("heard %.1f seconds from %s", len(heard) / 2 / RATE, track.participant.identity)
                    self._unanswered += heard
                    self._reply = asyncio.create_task(self._answer(self._unanswered, track.participant.identity))
        finally:
            stream.close()

    async def _interrupt(self) -> None:
        if self._reply is not None and not self._reply.done():
            self._reply.cancel()  # first stop what pushes,
            dropped = self.voice.clear()  # then drop what still waits to be sent
            if dropped:
                log.info("interrupted, %.1f seconds not spoken", dropped)
        await self._state("listening")

    async def _answer(self, heard: bytes, speaker: str) -> None:
        try:
            if self._llm is None:
                await asyncio.sleep(ECHO_DELAY)
                await self._speak(heard)
            else:
                await self._converse(heard, speaker)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # the conversation goes on
            log.error("no answer: %s", e)
            self._unanswered = b""
        await self._state("listening")

    async def _converse(self, heard: bytes, speaker: str) -> None:
        assert self._llm is not None
        await self._state("thinking")
        text = (await self._llm.transcribe(heard, RATE)).strip()
        if not text:
            self._unanswered = b""
            return
        log.info("%s said: %s", speaker, text)
        history = self._history + [{"role": "user", "content": text}]
        answer = (await self._llm.chat(history[-HISTORY:])).strip()
        speech = await self._llm.speak(answer, RATE) if answer else b""
        # Nothing is kept until the agent speaks: if the user goes on talking
        # before that, this answer is dropped and the next one covers both.
        log.info("answer: %s", answer)
        self._history = history + [{"role": "assistant", "content": answer}]
        await self._transcript(text, speaker)
        await self._transcript(answer, None)
        await self._speak(speech)

    async def _speak(self, pcm: bytes) -> None:
        self._unanswered = b""
        await self._state("speaking")
        await self.voice.push(pcm)  # sent at the speed it is played
        await self.voice.drain()

    # The page shows what the agent is doing and what was said. These are
    # ordinary room messages, with the forms the SDK documents.

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    async def _transcript(self, text: str, speaker: Optional[str]) -> None:
        self._segments += 1
        await self._send(rtc.send_transcript(self.room, text[:1000], segment=str(self._segments), final=True, speaker=speaker))

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:  # messages are not open yet, for example
            log.debug("message not sent: %s", e.code)

    async def close(self) -> None:
        if self._reply is not None:
            self._reply.cancel()
        if self._llm is not None:
            await self._llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Voice agent",
        ttl=600,  # seconds to join; get_token below supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything. The agent speaks
        # (microphone), listens, and sends its state and the transcript as messages.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when the agent has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended. The agent is a participant
    like any other, and its minutes count like anyone else's."""
    tokens = AccessToken(config.api_secret)

    # purpleume:excerpt start
    async def mint() -> str:
        return mint_token(tokens, room_name)

    agent: Optional[Agent] = None
    early: List[rtc.RemoteAudioTrack] = []  # tracks that arrive before the agent is ready

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source != "microphone":
                return
            if agent is not None:
                agent.offer(event.track)
            else:
                early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            # When the server removed the agent or closed the room, error.reason
            # says why; spending_limit means the account reached its spending limit.
            why = event.error.reason if event.error is not None and event.error.reason else None
            log.info("left %s: %s%s", room_name, event.reason, f" ({why})" if why else "")

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    log.info("joined %s as %s (%s)", room_name, IDENTITY, config.mode)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        agent = Agent(room, voice, config)
        for track in early:
            agent.offer(track)
    # purpleume:excerpt end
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
    room = sys.argv[1] if len(sys.argv) > 1 else "voice-agent"
    asyncio.run(run(room, config))


if __name__ == "__main__":
    main()
