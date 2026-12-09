"""Live captions for a purpleUMe room, with AssemblyAI Universal Streaming.

    python captioner.py <room>

The captioner joins the room as a participant that publishes nothing,
receives every microphone as its own track and keeps one AssemblyAI
streaming session per speaker. The words of a turn become a partial line
while it goes on, and the formatted turn the final line, sent as transcript
messages. server.py starts one for every room of its page; run this file on
its own to caption a room of your own application.
"""

from __future__ import annotations

import asyncio
import logging
import os
import sys
from dataclasses import dataclass
from typing import Awaitable, Callable, Dict, Optional, Set

from purpleume import AccessToken, Grants, ValidationError, rtc

from assemblyai import RATE, AssemblyAIConfig, Session

log = logging.getLogger("captioner")

IDENTITY = "captioner"
SEND_EVERY = 0.1  # seconds of audio in one WebSocket message (AssemblyAI takes 50 ms to 1 s)
LEAVE_AFTER = 30.0  # seconds alone in the room before the captioner leaves
MAX_LINE = 1000  # characters of one caption line


@dataclass(frozen=True)
class Config:
    api_secret: str
    assemblyai: AssemblyAIConfig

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
        return cls(api_secret=secret, assemblyai=AssemblyAIConfig.from_env(env))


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
Open = Callable[[AssemblyAIConfig], Awaitable[Session]]


class Speaker:
    """Captions one microphone through its own AssemblyAI session. Every
    message of a turn shares a segment; the formatted turn closes it."""

    def __init__(self, identity: str, config: AssemblyAIConfig, send: Send, open_session: Open = Session.open) -> None:
        self.identity, self.config, self.send, self.open_session = identity, config, send, open_session

    # purpleume:excerpt start
    async def caption(self, track: rtc.RemoteAudioTrack) -> None:
        """Streams the track to AssemblyAI until it ends, and captions the turns."""
        session = await self.open_session(self.config)
        turns = asyncio.create_task(self._lines(session))
        stream = track.stream(RATE)  # 16 kHz mono PCM, as declared in the URL
        piece = int(SEND_EVERY * RATE) * 2
        batch = bytearray()
        try:
            while not turns.done():
                try:
                    batch += (await asyncio.wait_for(anext(stream), SEND_EVERY)).data
                except asyncio.TimeoutError:
                    batch += bytes(piece)  # muted: silence, so that a turn can end
                except StopAsyncIteration:
                    break
                if len(batch) >= piece:
                    await session.send_audio(bytes(batch))
                    batch.clear()
        finally:
            stream.close()
            await session.terminate()  # AssemblyAI sends the last turn, then closes
            try:
                await asyncio.wait_for(turns, 5)
            except asyncio.TimeoutError:
                await session.close()

    async def _lines(self, session: Session) -> None:
        async for turn in session.turns():
            if turn.text:
                segment = "%s-%d" % (self.identity, turn.order)
                language = turn.language or self.config.language
                await self.send(segment, turn.text[:MAX_LINE], turn.final, self.identity, language)

    # purpleume:excerpt end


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


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when the captioner has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    tasks: Set["asyncio.Task[None]"] = set()
    joined: Optional[rtc.Room] = None
    early = []

    def start(room: rtc.Room, track: rtc.RemoteAudioTrack) -> None:
        identity = track.participant.identity

        async def send(segment: str, text: str, final: bool, speaker: str, language: Optional[str]) -> None:
            await send_line(room, segment, text, final, speaker, language)

        async def caption() -> None:
            try:
                await Speaker(identity, config.assemblyai, send).caption(track)
            except Exception as e:  # one speaker's session failed; the others go on
                log.error("no captions for %s: %s", identity, e)

        log.info("captioning %s", identity)
        task = asyncio.create_task(caption())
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
    log.info("joined %s, captions from AssemblyAI", room_name)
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
