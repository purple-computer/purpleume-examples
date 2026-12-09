"""A LangChain agent that takes part in a purpleUMe call by voice.

    python agent.py <room>

It joins the room as a participant called ``agent``, listens to every
microphone, turns each utterance into text (speech.py), hands it to a
LangChain agent that can call tools (brain.py), and speaks the answer into
the room while sending both sides as captions. A question typed in the app
and sent on the topic ``agent.ask`` gets the same treatment. When somebody
talks over the agent, it stops speaking. server.py starts and stops it.
"""

from __future__ import annotations

import array
import asyncio
import json
import logging
import math
import os
import re
import sys
from dataclasses import dataclass
from typing import Awaitable, Callable, Dict, List, Optional, Set

from purpleume import AccessToken, Grants, ValidationError, rtc

from brain import Brain, BrainConfig
from speech import Speech, SpeechConfig

log = logging.getLogger("agent")

IDENTITY = "agent"
ASK_TOPIC = "agent.ask"  # typed questions from the app
RATE = 24000  # Hz: what the agent hears and speaks, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves
RESOLUTIONS = ("audio", "720p", "1080p")
SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=[。！？])")


@dataclass(frozen=True)
class Config:
    api_secret: str
    brain: BrainConfig
    speech: SpeechConfig
    level: int = 500  # RMS of a 20 ms chunk (16-bit) above which it counts as speech
    max_resolution: str = "720p"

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
        resolution = env.get("MAX_RESOLUTION") or "720p"
        if resolution not in RESOLUTIONS:
            raise ValueError("MAX_RESOLUTION must be audio, 720p or 1080p")
        return cls(api_secret=secret, brain=BrainConfig.from_env(env), speech=SpeechConfig.from_env(env),
                   level=level, max_resolution=resolution)


def mint_token(tokens: AccessToken, room: str, max_resolution: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Shop assistant",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution=max_resolution,  # the same value as the people's tokens
        # Written out: a token without grants allows everything. The agent
        # speaks, listens and sends messages; no camera or screen.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts 16-bit mono PCM into utterances by loudness. Feed it chunks of
    about 20 ms; it returns "start" when somebody begins to speak, the sound of
    the utterance when they have stopped (b"" when it was too short), and
    None otherwise."""

    START = 3  # loud chunks in a row that begin an utterance
    END = 0.7  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 15.0  # seconds; a longer utterance is cut here

    def __init__(self, level: int, rate: int = RATE) -> None:
        self.rate, self.level = rate, level
        self._sound = bytearray()
        self._talking = False
        self._loud = 0
        self._quiet = 0.0
        self._spoken = 0.0

    @property
    def talking(self) -> bool:
        return self._talking

    def feed(self, pcm: bytes) -> Optional[object]:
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
        return sound if spoken >= self.SHORTEST else b""


def sentences(text: str) -> List[str]:
    return [s.strip() for s in SENTENCE_END.split(text) if s.strip()]


async def send_again(send: Callable[[], Awaitable[object]], what: str) -> None:
    """Tried again while the message connection opens: right after joining
    it can still answer not_connected."""
    for attempt in range(5):
        try:
            await send()
            return
        except rtc.RTCError as e:
            if e.code != "not_connected" or attempt == 4:
                log.debug("%s not sent: %s", what, e.code)
                return
            await asyncio.sleep(0.5)


class VoiceAgent:
    """Answers one utterance at a time. When somebody starts to speak while
    the agent talks, the answer is cancelled and its sound dropped."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, brain: Brain, speech: Speech, config: Config) -> None:
        self.room, self.voice, self.brain, self.speech, self.config = room, voice, brain, speech, config
        self._reply: Optional["asyncio.Task[None]"] = None
        self._segments = 0

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        who = track.participant.identity
        stream = track.stream(RATE)
        utterances = Utterances(self.config.level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not utterances.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from somebody who muted mid-sentence
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                if heard == "start":
                    await self.interrupt()
                elif isinstance(heard, bytes) and heard:
                    self.reply(self._heard(heard, who))
        finally:
            stream.close()

    def on_message(self, room: rtc.Room, message: rtc.Message) -> None:
        """A question typed in the app: {"text": "..."} on the topic agent.ask."""
        if message.topic != ASK_TOPIC or message.sender is None:
            return
        try:
            text = json.loads(message.payload).get("text")
        except (ValueError, AttributeError):
            return
        if isinstance(text, str) and text.strip():
            self.reply(self.converse(text.strip()[:1000], message.sender.identity))

    def reply(self, work: Awaitable[None]) -> None:
        if self._reply is not None and not self._reply.done():
            self._reply.cancel()
        self._reply = asyncio.create_task(self._answer(work))

    async def interrupt(self) -> None:
        if self._reply is not None and not self._reply.done():
            self._reply.cancel()  # stops the model call or the speech
            log.info("interrupted, %.1f seconds not spoken", self.voice.clear())
            await self._state("listening")

    async def _answer(self, work: Awaitable[None]) -> None:
        try:
            await work
        except asyncio.CancelledError:
            raise
        except Exception as e:  # the conversation goes on
            log.error("no answer: %s", e)
        await self._state("listening")

    async def _heard(self, sound: bytes, who: str) -> None:
        await self._state("thinking")
        text = await self.speech.transcribe(sound, RATE)
        if text:
            await self.converse(text, who)

    # purpleume:excerpt start
    async def converse(self, text: str, who: str) -> None:
        """One turn: the caption of what was said, the LangChain agent (with
        its tool calls), and the answer spoken sentence by sentence."""
        await self._transcript(text, speaker=who)
        await self._state("thinking")  # tool calls can take seconds
        answer = await self.brain.answer(text, who)
        if not answer:
            return
        segment = self._next_segment()
        spoken: List[str] = []
        for sentence in sentences(answer):
            pcm = await self.speech.speak(sentence, RATE)
            if not spoken:
                await self._state("speaking")
            spoken.append(sentence)
            await self.voice.push(pcm)  # queued: it plays while the next sentence is made
            await self._transcript(" ".join(spoken), segment=segment, final=False)
        await self.voice.drain()
        await self._transcript(answer, segment=segment, final=True)

    # purpleume:excerpt end

    def _next_segment(self) -> str:
        self._segments += 1
        return "agent-%d" % self._segments

    async def _transcript(self, text: str, speaker: Optional[str] = None, segment: Optional[str] = None,
                          final: bool = True) -> None:
        seg = segment or self._next_segment()
        await send_again(lambda: rtc.send_transcript(self.room, text[:1000], segment=seg, final=final, speaker=speaker,
                                                     language=self.speech.config.language), "caption")

    async def _state(self, state: rtc.AgentState) -> None:
        await send_again(lambda: rtc.send_agent_state(self.room, state), "state")

    async def close(self) -> None:
        if self._reply is not None:
            self._reply.cancel()
            await asyncio.gather(self._reply, return_exceptions=True)


async def run(room_name: str, config: Config, brain: Optional[Brain] = None, speech: Optional[Speech] = None,
              stop: Optional[asyncio.Event] = None) -> None:
    """Joins the room and returns when ``stop`` is set, when the agent has been
    alone for LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)
    brain = brain or Brain(config.brain)
    speech = speech or Speech(config.speech)
    stop = stop or asyncio.Event()
    agent: Optional[VoiceAgent] = None
    early: List[rtc.RemoteAudioTrack] = []
    listeners: Set["asyncio.Task[None]"] = set()

    async def mint() -> str:
        return mint_token(tokens, room_name, config.max_resolution)

    def start(track: rtc.RemoteAudioTrack) -> None:
        assert agent is not None
        log.info("listening to %s", track.participant.identity)
        task = asyncio.create_task(agent.listen(track))
        listeners.add(task)
        task.add_done_callback(listeners.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                start(event.track) if agent is not None else early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        if agent is not None:
            agent.on_message(room, message)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event,
                             on_message=on_message, get_token=mint)
    log.info("joined %s, answers from %s", room_name, config.brain.model)
    try:
        async with room:
            voice = rtc.AudioSource(RATE)
            await room.publish(voice)
            agent = VoiceAgent(room, voice, brain, speech, config)
            for track in early:
                start(track)
            await agent._state("listening")
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER and not stop.is_set():
                try:
                    await asyncio.wait_for(stop.wait(), 1)
                except asyncio.TimeoutError:
                    pass
                alone = alone + 1 if not room.participants else 0.0
            for task in list(listeners):
                task.cancel()
            await asyncio.gather(*listeners, return_exceptions=True)
            await agent.close()
    finally:
        await speech.close()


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
    for noisy in ("httpx", "httpx2", "openai"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    load_env_file()
    if len(sys.argv) != 2:
        sys.exit("usage: python agent.py <room>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1], config))


if __name__ == "__main__":
    main()
