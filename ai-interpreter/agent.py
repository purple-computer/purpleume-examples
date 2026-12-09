"""An AI interpreter in a purpleUMe room: what each person says reaches the
others as captions in their own language, and, when the session asks for it,
as speech.

    python agent.py [room] [--voice]

Each participant's language comes from their token's metadata,
{"language": "ja"}. The interpreter hears every microphone, turns each
utterance into text in the speaker's language (speech.py), translates it into
the language of every other listener (translate.py) and sends each listener
the caption in their language. server.py starts one for every session of its
page; run this file on its own to send the interpreter into a room of your own
application.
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
from typing import Awaitable, Dict, List, Optional, Set, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from speech import Speech, SpeechConfig
from translate import LANGUAGES, TranslateConfig, Translator

log = logging.getLogger("agent")

RATE = 24000  # Hz: what the agent hears and speaks, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "interpreter"
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves


@dataclass(frozen=True)
class Config:
    api_secret: str
    translate: TranslateConfig
    speech: SpeechConfig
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
        return cls(api_secret=secret, translate=TranslateConfig.from_env(env), speech=SpeechConfig.from_env(env), level=level)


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


def language_of(participant: rtc.Participant) -> Optional[str]:
    """The language in the participant's token metadata, {"language": "ja"}."""
    try:
        language = json.loads(participant.metadata or "{}").get("language")
    except (ValueError, AttributeError):
        return None
    return language if language in LANGUAGES else None


class Agent:
    """Hears every speaker at the same time. Each utterance is translated into
    the language of every other listener and sent to each of them as a
    caption; with ``voice``, the translations are also spoken, one after the
    other."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config, speak: bool = False,
                 speech: Optional[Speech] = None, translator: Optional[Translator] = None) -> None:
        self.room, self.voice, self.config, self.speak = room, voice, config, speak
        self.speech = speech or Speech(config.speech)
        self.translator = translator or Translator(config.translate)
        self._tasks: Set["asyncio.Task[None]"] = set()
        self._turn = asyncio.Lock()  # one utterance at a time, in the order they ended
        self._segments = 0

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        self._start(self._listen(track))

    def _start(self, work: Awaitable[None]) -> None:
        task: "asyncio.Task[None]" = asyncio.ensure_future(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _listen(self, track: rtc.RemoteAudioTrack) -> None:
        speaker = track.participant
        language = language_of(speaker)
        if language is None:
            log.info("%s has no language in its token: not interpreted", speaker.identity)
            return
        log.info("listening to %s in %s", speaker.identity, language)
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
                if isinstance(heard, bytes) and heard:
                    log.info("heard %.1f seconds from %s", len(heard) / 2 / RATE, speaker.identity)
                    self._start(self._turned(heard, speaker, language))
        finally:
            stream.close()

    async def _turned(self, heard: bytes, speaker: rtc.Participant, language: str) -> None:
        try:
            said = (await self.speech.transcribe(heard, RATE, language)).strip()
            if said:
                async with self._turn:
                    await self._interpret(said, speaker, language)
                    await self._state("listening")
        except asyncio.CancelledError:
            raise
        except Exception as e:  # the session goes on
            log.error("not interpreted: %s", e)

    def listeners(self) -> Dict[str, List[str]]:
        """language -> identities of the people in the room who read it."""
        by_language: Dict[str, List[str]] = {}
        for p in self.room.participants:
            language = language_of(p)
            if language is not None:
                by_language.setdefault(language, []).append(p.identity)
        return by_language

    # purpleume:excerpt start
    async def _interpret(self, said: str, speaker: rtc.Participant, source: str) -> None:
        segment = self._next_segment()
        listeners = self.listeners()
        # Those who read the speaker's language get the words as said.
        same = listeners.pop(source, None) or [speaker.identity]
        await self._caption(said, speaker.identity, source, segment, same)
        for target, identities in listeners.items():
            await self._state("thinking")
            translated = await self.translator.translate(said, source, target)
            if not translated:
                continue
            # Each caption goes only to the people who read that language.
            await self._caption(translated, speaker.identity, target, segment, identities)
            if self.speak:
                await self._state("speaking")
                await self.voice.push(await self.speech.speak(translated, target, RATE))
        self.translator.remember(speaker.name or speaker.identity, said)
        await self.voice.drain()

    async def _caption(self, text: str, speaker: str, language: str, segment: str, to: List[str]) -> None:
        await self._send(rtc.send_transcript(self.room, text[:1000], segment="%s-%s" % (segment, language),
                                             final=True, speaker=speaker, language=language, to=to[:16]))

    # purpleume:excerpt end

    # What the agent is doing and what was said, as room messages with the
    # forms the SDK documents (topics agent.state and transcript).

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    def _next_segment(self) -> str:
        self._segments += 1
        return str(self._segments)

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)

    async def close(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        await self.speech.close()
        await self.translator.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Interpreter",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config, speak: bool = False) -> None:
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

    room = await asyncio.wait_for(
        rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint), 30)
    log.info("joined %s, translations from %s%s", room_name, config.translate.model, ", spoken" if speak else "")
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        agent = Agent(room, voice, config, speak)
        for track in early:
            agent.offer(track)
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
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
    args = [a for a in sys.argv[1:] if a != "--voice"]
    asyncio.run(run(args[0] if args else "interpreter", config, speak="--voice" in sys.argv[1:]))


if __name__ == "__main__":
    main()
