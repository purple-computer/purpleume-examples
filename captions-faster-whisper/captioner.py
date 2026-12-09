"""Live captions for a purpleUMe room, with faster-whisper on this machine.

    python captioner.py <room>

The captioner joins the room as a participant that publishes nothing,
receives every microphone as its own track, cuts each one into phrases and
sends what Whisper hears as transcript messages: a partial line about every
second while somebody speaks, and the final line when they pause. server.py
starts one for every room of its page; run this file on its own to caption a
room of your own application.
"""

from __future__ import annotations

import asyncio
import logging
import os
import sys
from dataclasses import dataclass
from typing import Awaitable, Callable, Dict, Optional, Set

from purpleume import AccessToken, Grants, ValidationError, rtc

from whisper import RATE, Phrases, Whisper, WhisperConfig

log = logging.getLogger("captioner")

IDENTITY = "captioner"
CHUNK = 0.02  # seconds in one chunk of a stream
LEAVE_AFTER = 30.0  # seconds alone in the room before the captioner leaves
MAX_LINE = 1000  # characters of one caption line


@dataclass(frozen=True)
class Config:
    api_secret: str
    whisper: WhisperConfig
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
            level = int(env.get("CAPTION_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("CAPTION_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("CAPTION_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, whisper=WhisperConfig.from_env(env), level=level)


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Captions",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="720p",  # the same value as the people's tokens
        # Written out: a token without grants allows everything. The
        # captioner listens and sends messages; it publishes nothing.
        grants=Grants(publish=False, subscribe=True, message=True),
    )


Send = Callable[[str, str, bool, str, Optional[str]], Awaitable[None]]


class Speaker:
    """Captions one microphone: its phrases go to Whisper, and the text comes
    back as transcript lines with one segment per phrase."""

    def __init__(self, identity: str, whisper: Whisper, send: Send, level: int) -> None:
        self.identity, self.whisper, self.send = identity, whisper, send
        self.phrases = Phrases(level)
        self._count = 0
        self._partial: Optional["asyncio.Task[None]"] = None
        self._finals: "asyncio.Queue[Optional[tuple]]" = asyncio.Queue()

    def segment(self) -> str:
        return "%s-%d" % (self.identity, self._count)

    # purpleume:excerpt start
    async def caption(self, track: rtc.RemoteAudioTrack) -> None:
        """Reads the track until it ends; finals are transcribed in order."""
        stream = track.stream(RATE)  # 16 kHz mono PCM, what Whisper takes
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
                heard = self.phrases.feed(pcm)
                if heard is None:
                    continue
                kind, sound = heard
                if kind == "partial":
                    # Skipped while the model is busy: the final line catches up.
                    if not self.whisper.busy and (self._partial is None or self._partial.done()):
                        self._partial = asyncio.create_task(self._line(self.segment(), sound, False))
                else:
                    if sound:
                        self._finals.put_nowait((self.segment(), sound))
                    self._count += 1  # the next phrase gets a new segment
        finally:
            stream.close()
            self._finals.put_nowait(None)
            await finals

    # purpleume:excerpt end

    async def _line(self, segment: str, sound: bytes, final: bool) -> None:
        try:
            text, language = await self.whisper.transcribe(sound)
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


async def run(room_name: str, config: Config, whisper: Optional[Whisper] = None) -> None:
    """Joins the room and returns when the captioner has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)
    whisper = whisper or Whisper(config.whisper)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    tasks: Set["asyncio.Task[None]"] = set()
    joined: Optional[rtc.Room] = None
    early = []

    def start(room: rtc.Room, track: rtc.RemoteAudioTrack) -> None:
        identity = track.participant.identity

        async def send(segment: str, text: str, final: bool, speaker: str, language: Optional[str]) -> None:
            await send_line(room, segment, text, final, speaker, language)

        log.info("captioning %s", identity)
        task = asyncio.create_task(Speaker(identity, whisper, send, config.level).caption(track))
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                start(room, event.track) if joined is not None else early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    joined = room
    log.info("joined %s, captions from the %s model", room_name, config.whisper.model)
    async with room:
        for track in early:
            start(room, track)
        alone = 0.0
        try:
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            for task in list(tasks):
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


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
    for noisy in ("httpx", "httpx2", "huggingface_hub", "faster_whisper"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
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
