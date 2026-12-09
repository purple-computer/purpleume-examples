"""A voice agent in a purpleUMe room that speaks with an ElevenLabs voice.

    python agent.py [room]

It listens to the caller, turns each utterance into text, streams an answer
from a chat model (llm.py) and speaks it phrase by phrase with a voice of
ElevenLabs (voice.py), with a caption for each phrase when it starts to play. server.py starts one for every conversation of its page; run this file
on its own to send the agent into a room of your own application.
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
from typing import Awaitable, Callable, Dict, List, Optional, Set, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLM, LLMConfig, sentences
from voice import RATE, Voice, VoiceConfig

log = logging.getLogger("agent")

CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "agent"
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves
HISTORY = 20  # messages of the conversation kept for the model


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
    voice: VoiceConfig
    name: str = "Assistant"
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
        if not env.get("OPENAI_API_KEY") and not env.get("OPENAI_BASE_URL"):
            raise ValueError("Set OPENAI_API_KEY (see .env.example).")
        voice = VoiceConfig.from_env(env)
        try:
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), voice=voice,
                   name=(env.get("AGENT_NAME") or "Assistant")[:40], level=level)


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


class Agent:
    """Listens to the caller. Each utterance becomes a streamed answer, spoken
    phrase by phrase in the character's voice. When the caller talks over the agent, it stops
    speaking: the open requests are closed and the queued sound is dropped."""

    def __init__(self, room: rtc.Room, audio: rtc.AudioSource, config: Config,
                 llm: Optional[LLM] = None, voice: Optional[Voice] = None) -> None:
        self.room, self.audio, self.config = room, audio, config
        self.tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()
        self.llm = llm or LLM(config.llm)
        self.voice = voice or Voice(config.voice)
        self._reply: Optional[asyncio.Task[None]] = None
        self._captions: Set["asyncio.Task[None]"] = set()  # captions waiting for their phrase to play
        self._history: List[Dict[str, str]] = []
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
            self._reply.cancel()  # closes the streams of the chat model and of ElevenLabs
            for caption in list(self._captions):
                caption.cancel()  # phrases that will not be played
            dropped = self.audio.clear()  # and drops what still waits to be sent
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

    # purpleume:excerpt start
    async def _converse(self, heard: bytes, speaker: str) -> None:
        await self._state("thinking")
        text = (await self.llm.transcribe(heard, RATE)).strip()
        if not text:
            return
        await self._transcript(text, speaker=speaker)
        self._history.append({"role": "user", "content": text})
        played: List[str] = []  # the phrases the caller has started to hear
        sent: List[str] = []  # the phrases sent to ElevenLabs
        segment = self._next_segment()
        try:
            async for phrase in sentences(self.llm.chat(self._history[-HISTORY:])):
                first = True
                # One request at a time: the next phrase is made while this one plays.
                # The text before it keeps the intonation of the answer connected.
                async for pcm in self.voice.stream(phrase, previous=join(sent, self.config.llm.language)):
                    if first:
                        # Its caption goes out when the sound queued before it has played.
                        self._at(self.audio.queued, lambda p=phrase: self._playing(p, played, segment))
                        first = False
                    await self.audio.push(pcm)  # waits while the buffer of the track is full
                sent.append(phrase)
            await self.audio.drain()
            await asyncio.gather(*self._captions)
        finally:
            answer = join(played, self.config.llm.language)  # what was heard before any interruption
            if answer:
                self._history.append({"role": "assistant", "content": answer})
                await self._transcript(answer, segment=segment)

    async def _playing(self, phrase: str, played: List[str], segment: str) -> None:
        if not played:
            await self._state("speaking")
            # Which character speaks, so the page can show its picture.
            await self._send(self.room.send_message(json.dumps({"name": self.config.name}), topic="agent.character"))
        played.append(phrase)
        await self._transcript(join(played, self.config.llm.language), segment=segment, final=False)

    # purpleume:excerpt end

    def _at(self, delay: float, work: Callable[[], Awaitable[None]]) -> None:
        async def later() -> None:
            await asyncio.sleep(delay)
            await work()

        task = asyncio.create_task(later())
        self._captions.add(task)
        task.add_done_callback(self._captions.discard)

    # What the agent is doing and what was said, as room messages with the
    # forms the SDK documents (topics agent.state and transcript).

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    def _next_segment(self) -> str:
        self._segments += 1
        return str(self._segments)

    async def _transcript(self, text: str, speaker: Optional[str] = None, segment: Optional[str] = None,
                          final: bool = True) -> None:
        await self._send(rtc.send_transcript(self.room, text[:1000], segment=segment or self._next_segment(),
                                             final=final, speaker=speaker, language=self.config.llm.language))

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)

    async def close(self) -> None:
        if self._reply is not None:
            self._reply.cancel()
        for caption in list(self._captions):
            caption.cancel()
        await self.llm.close()
        await self.voice.close()


def join(sentences: List[str], language: Optional[str]) -> str:
    """Japanese and Chinese sentences follow each other without a space."""
    return ("" if language in ("ja", "zh") else " ").join(sentences)


def mint_token(tokens: AccessToken, room: str, name: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name=name,
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when the agent has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name, config.name)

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
    log.info("joined %s as %s, voice %s (%s)", room_name, config.name, config.voice.voice_id, config.voice.model)
    async with room:
        audio = rtc.AudioSource(RATE)
        await room.publish(audio)
        agent = Agent(room, audio, config)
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
    asyncio.run(run(sys.argv[1] if len(sys.argv) > 1 else "voice-agent", config))


if __name__ == "__main__":
    main()
