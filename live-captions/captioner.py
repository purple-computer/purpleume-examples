"""Live captions for a purpleUMe room, with Whisper behind an OpenAI-style API.

    python captioner.py <room>

The captioner joins the room as a participant that publishes nothing,
receives every microphone as its own track, cuts each one into phrases and
sends each phrase to /audio/transcriptions. The text goes back into the room
with send_transcript: a partial line about every second while somebody
speaks, and the final line when they pause. server.py starts one when a room
starts (webhook) or when you ask for it; run this file on its own to caption
one room.
"""

from __future__ import annotations

import array
import asyncio
import logging
import math
import os
import sys
from dataclasses import dataclass
from typing import Awaitable, Callable, Dict, List, Optional, Set, Tuple

from purpleume import AccessToken, Grants, ValidationError, rtc

from speech import Speech, SpeechConfig

log = logging.getLogger("captioner")

IDENTITY = "captions"
RATE = 16000  # Hz: what Whisper takes, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
LEAVE_AFTER = 30.0  # seconds alone in the room before the captioner leaves
MAX_LINE = 1000  # characters of one caption line
RESOLUTIONS = ("audio", "720p", "1080p")


@dataclass(frozen=True)
class Config:
    api_secret: str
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
            level = int(env.get("CAPTION_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("CAPTION_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("CAPTION_VAD_LEVEL must be between 1 and 32767")
        resolution = env.get("MAX_RESOLUTION") or "720p"
        if resolution not in RESOLUTIONS:
            raise ValueError("MAX_RESOLUTION must be audio, 720p or 1080p")
        return cls(api_secret=secret, speech=SpeechConfig.from_env(env), level=level, max_resolution=resolution)


def mint_token(tokens: AccessToken, room: str, max_resolution: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Captions",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution=max_resolution,  # the same value as the people's tokens
        # Written out: a token without grants allows everything. The
        # captioner listens and sends messages; it publishes nothing.
        grants=Grants(publish=False, subscribe=True, message=True),
    )


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Phrases:
    """Cuts one speaker's 16-bit mono PCM into phrases by loudness. Feed it
    chunks of about 20 ms. It returns ("partial", sound so far) about every
    PARTIAL_EVERY seconds while somebody speaks, ("final", sound) when they
    pause, and None otherwise."""

    START = 3  # loud chunks in a row that begin a phrase
    END = 0.6  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 12.0  # seconds; a longer phrase is cut here
    PARTIAL_EVERY = 1.0  # seconds between partial lines

    def __init__(self, level: int, rate: int = RATE) -> None:
        self.rate, self.level = rate, level
        self._sound = bytearray()
        self._talking = False
        self._loud = 0
        self._quiet = 0.0
        self._spoken = 0.0
        self._since_partial = 0.0

    @property
    def talking(self) -> bool:
        return self._talking

    def feed(self, pcm: bytes) -> Optional[Tuple[str, bytes]]:
        seconds = len(pcm) / 2 / self.rate
        loud = rms(pcm) >= self.level
        self._sound += pcm
        if not self._talking:
            self._loud = self._loud + 1 if loud else 0
            del self._sound[: max(0, len(self._sound) - int(self.BEFORE * self.rate) * 2)]
            if self._loud >= self.START:
                self._talking, self._quiet, self._spoken, self._since_partial = True, 0.0, self._loud * seconds, 0.0
            return None
        self._quiet = 0.0 if loud else self._quiet + seconds
        self._spoken += seconds if loud else 0.0
        self._since_partial += seconds
        if self._quiet < self.END and len(self._sound) < self.LONGEST * self.rate * 2:
            if self._since_partial >= self.PARTIAL_EVERY:
                self._since_partial = 0.0
                return ("partial", bytes(self._sound))
            return None
        self._talking, self._loud = False, 0
        sound, spoken = bytes(self._sound), self._spoken
        self._sound.clear()
        return ("final", sound if spoken >= self.SHORTEST else b"")


# (segment, text, final, speaker, language)
Send = Callable[[str, str, bool, str, Optional[str]], Awaitable[None]]


class Speaker:
    """Captions one microphone. Each phrase is one segment: its partial lines
    are replaced by the final one in the apps."""

    def __init__(self, identity: str, speech: Speech, send: Send, level: int) -> None:
        self.identity, self.speech, self.send = identity, speech, send
        self.phrases = Phrases(level)
        self._count = 0
        self._partial: Optional["asyncio.Task[None]"] = None
        self._finals: "asyncio.Queue[Optional[Tuple[str, bytes]]]" = asyncio.Queue()

    def segment(self) -> str:
        return "%s-%d" % (self.identity, self._count)

    async def caption(self, track: rtc.RemoteAudioTrack) -> None:
        """Reads the track until it ends; final lines are sent in order."""
        stream = track.stream(RATE)
        finals = asyncio.create_task(self._final_lines())
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not self.phrases.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from somebody who muted mid-phrase
                except StopAsyncIteration:
                    return
                self.feed(pcm)
        finally:
            stream.close()
            self._finals.put_nowait(None)
            await finals

    def feed(self, pcm: bytes) -> None:
        heard = self.phrases.feed(pcm)
        if heard is None:
            return
        kind, sound = heard
        if kind == "partial":
            # One request per speaker at a time: a slow server skips partial lines, the final one catches up.
            if self._partial is None or self._partial.done():
                self._partial = asyncio.create_task(self._line(self.segment(), sound, False))
            return
        if sound:
            self._finals.put_nowait((self.segment(), sound))
        self._count += 1  # the next phrase gets a new segment

    async def _line(self, segment: str, sound: bytes, final: bool) -> None:
        try:
            text, language = await self.speech.transcribe(sound, RATE)
        except Exception as e:  # the captions go on
            log.error("no caption for %s: %s", self.identity, e)
            return
        if text:
            await self.send(segment, text[:MAX_LINE], final, self.identity, language)

    async def _final_lines(self) -> None:
        while (item := await self._finals.get()) is not None:
            if self._partial is not None:
                await asyncio.gather(self._partial, return_exceptions=True)  # a partial never follows its final
            await self._line(item[0], item[1], True)


async def send_line(room: rtc.Room, segment: str, text: str, final: bool, speaker: str, language: Optional[str]) -> None:
    """send_transcript, tried again while the message connection opens:
    right after joining it can still answer not_connected."""
    for attempt in range(5):
        try:
            await rtc.send_transcript(room, text, segment=segment, final=final, speaker=speaker, language=language)
            return
        except rtc.RTCError as e:
            if e.code != "not_connected" or attempt == 4:
                log.warning("caption not sent: %s", e.code)
                return
            await asyncio.sleep(0.5)


async def run(room_name: str, config: Config, speech: Optional[Speech] = None,
              stop: Optional[asyncio.Event] = None) -> None:
    """Joins the room and returns when ``stop`` is set, when the captioner has
    been alone in it for LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)
    speech = speech or Speech(config.speech)
    stop = stop or asyncio.Event()

    async def mint() -> str:
        return mint_token(tokens, room_name, config.max_resolution)

    tasks: Set["asyncio.Task[None]"] = set()
    early: List[rtc.RemoteAudioTrack] = []
    joined: Optional[rtc.Room] = None

    # purpleume:excerpt start
    def start(room: rtc.Room, track: rtc.RemoteAudioTrack) -> None:
        identity = track.participant.identity

        async def send(segment: str, text: str, final: bool, speaker: str, language: Optional[str]) -> None:
            await send_line(room, segment, text, final, speaker, language)

        log.info("captioning %s", identity)
        task = asyncio.create_task(Speaker(identity, speech, send, config.level).caption(track))
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        # Every microphone arrives as its own track, so each line has its speaker.
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                start(room, event.track) if joined is not None else early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    joined = room
    # purpleume:excerpt end
    log.info("joined %s, captions from %s", room_name, config.speech.model)
    async with room:
        for track in early:
            start(room, track)
        alone = 0.0
        try:
            while room.state != "disconnected" and alone < LEAVE_AFTER and not stop.is_set():
                try:
                    await asyncio.wait_for(stop.wait(), 1)
                except asyncio.TimeoutError:
                    pass
                alone = alone + 1 if not room.participants else 0.0
        finally:
            for task in list(tasks):
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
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
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    if len(sys.argv) != 2:
        sys.exit("usage: python captioner.py <room>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1], config))


if __name__ == "__main__":
    main()
