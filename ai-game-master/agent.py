"""A voice game master in a purpleUMe room: up to four players around one
virtual table.

    python agent.py [room]

It listens to every player's microphone, turns each utterance into text
(speech.py), collects what the players said while it was busy, asks the model
for the next part of the story (game.py), rolls the dice the model asks for
and shows each roll to the table, and speaks the story. server.py starts one
for every table of its page; run this file on its own to send the game master
into a room of your own application.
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
from typing import Awaitable, Dict, List, Optional, Set, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from game import INTRO, GameConfig, GameMaster, Roll
from speech import Speech, SpeechConfig

log = logging.getLogger("agent")

RATE = 24000  # Hz: what the agent hears and speaks, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "gm"
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves
SETTLE = 0.6  # seconds to wait for more players to finish before answering


@dataclass(frozen=True)
class Config:
    api_secret: str
    game: GameConfig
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
        return cls(api_secret=secret, game=GameConfig.from_env(env), speech=SpeechConfig.from_env(env), level=level)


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


SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=[。！？])")


def sentences(text: str) -> List[str]:
    """The answer in sentences, so the first one is spoken while the next is made."""
    return [s.strip() for s in SENTENCE_END.split(text) if s.strip()]


class Agent:
    """Hears every player. Each utterance becomes a line "Name: words"; the
    lines that arrive while the game master thinks or speaks wait, and go to
    the model together on its next turn. The game master does not stop when
    somebody talks over it: at a table, people talk at the same time."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config,
                 speech: Optional[Speech] = None, game: Optional[GameMaster] = None) -> None:
        self.room, self.voice, self.config = room, voice, config
        self.speech = speech or Speech(config.speech)
        self.game = game or GameMaster(config.game)
        self.turns: List[str] = []  # what the players said since the last answer
        self._wake = asyncio.Event()
        self._tasks: Set["asyncio.Task[None]"] = set()
        self._segments = 0
        self._opened = False

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        """Every player's microphone is heard at the same time."""
        if not self._opened:
            self._opened = True
            self._start(self._say(INTRO))
        self._start(self._listen(track))

    def _start(self, work: Awaitable[None]) -> None:
        task: "asyncio.Task[None]" = asyncio.ensure_future(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _listen(self, track: rtc.RemoteAudioTrack) -> None:
        player = track.participant
        log.info("listening to %s (%s)", player.name or player.identity, player.identity)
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
                    log.info("heard %.1f seconds from %s", len(heard) / 2 / RATE, player.identity)
                    self._start(self._hear(heard, player.identity, player.name or player.identity))
        finally:
            stream.close()

    async def _hear(self, heard: bytes, identity: str, name: str) -> None:
        try:
            said = (await self.speech.transcribe(heard, RATE)).strip()
        except Exception as e:
            log.error("not transcribed: %s", e)
            return
        if said:
            await self._transcript(said, identity)
            self.turns.append("%s: %s" % (name, said))
            self._wake.set()

    async def play(self) -> None:
        """Answers whenever players have spoken, one answer at a time."""
        while True:
            await self._wake.wait()
            await asyncio.sleep(SETTLE)  # let a second player finish too
            self._wake.clear()
            turns, self.turns = self.turns, []
            if not turns:
                continue
            try:
                await self._narrate(turns)
            except Exception as e:  # the game goes on
                log.error("no answer: %s", e)
            await self._state("listening")

    # purpleume:excerpt start
    async def _narrate(self, turns: List[str]) -> None:
        await self._state("thinking")
        # The model may call roll_dice; game.py rolls and _show_roll tells the table.
        story = await self.game.narrate(turns, on_roll=self._show_roll)
        if story:
            await self._say(story)

    async def _show_roll(self, roll: Roll) -> None:
        log.info("roll for %s (%s): d%d %s", roll.player, roll.reason, roll.sides, roll.rolls)
        await self._send(self.room.send_message(json.dumps(roll.message()), topic="game.roll"))

    async def _say(self, text: str) -> None:
        """Speaks sentence by sentence; the captions grow with the sound."""
        spoken: List[str] = []
        segment = self._next_segment()
        try:
            for sentence in sentences(text):
                pcm = await self.speech.speak(sentence, RATE)
                if not spoken:
                    await self._state("speaking")
                spoken.append(sentence)
                await self.voice.push(pcm)  # queued: it plays while the next sentence is made
                await self._transcript(" ".join(spoken), None, segment=segment, final=False)
            await self.voice.drain()
        finally:
            if spoken:
                await self._transcript(" ".join(spoken), None, segment=segment, final=True)

    # purpleume:excerpt end

    # What the agent is doing and what was said, as room messages with the
    # forms the SDK documents (topics agent.state and transcript).

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    def _next_segment(self) -> str:
        self._segments += 1
        return str(self._segments)

    async def _transcript(self, text: str, speaker: Optional[str], segment: Optional[str] = None, final: bool = True) -> None:
        await self._send(rtc.send_transcript(self.room, text[:1000], segment=segment or self._next_segment(),
                                             final=final, speaker=speaker))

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
        await self.game.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Game master",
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
    log.info("joined %s, answers from %s", room_name, config.game.model)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        agent = Agent(room, voice, config)
        for track in early:
            agent.offer(track)
        listening = asyncio.create_task(agent.play())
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
    asyncio.run(run(sys.argv[1] if len(sys.argv) > 1 else "game-table", config))


if __name__ == "__main__":
    main()
