"""An AI in a purpleUMe room that watches the user's camera and answers with
Gemini Live.

    python agent.py <room>

The agent joins the room, forwards the user's microphone continuously and
about one camera frame a second to a Gemini Live session, and publishes the
spoken answer as its own microphone. What the user asked and what the model
answered go to the room as transcript messages, and what the agent is doing
as agent state. server.py starts one for every conversation of its page; run
this file on its own to send the agent into a room of your own application.
"""

from __future__ import annotations

import asyncio
import logging
import os
import sys
import time
from dataclasses import dataclass
from typing import Awaitable, Callable, Dict, List, Optional, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from gemini import IN_RATE, OUT_RATE, Event, GeminiConfig, Session, jpeg

log = logging.getLogger("agent")

IDENTITY = "vision-agent"
SEND_EVERY = 0.1  # seconds of microphone audio in one message to Gemini
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves


@dataclass(frozen=True)
class Config:
    api_secret: str
    gemini: GeminiConfig
    frames_per_second: float = 1.0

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
            fps = float(env.get("FRAMES_PER_SECOND") or 1)
        except ValueError:
            raise ValueError("FRAMES_PER_SECOND must be a number") from None
        if not 0.1 <= fps <= 5:
            raise ValueError("FRAMES_PER_SECOND must be between 0.1 and 5")
        return cls(api_secret=secret, gemini=GeminiConfig.from_env(env), frames_per_second=fps)


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Vision assistant",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="720p",  # the same value as the user's token
        # Written out: a token without grants allows everything. The agent
        # speaks (a microphone track), sees and hears the user, and sends messages.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


class Agent:
    """Bridges the room and one Gemini Live session at a time."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config) -> None:
        self.room, self.voice, self.config = room, voice, config
        self.session: Optional[Session] = None
        self.video: Optional[rtc.RemoteVideoTrack] = None  # the picture the model sees
        self._turn = 0
        self._speaking = False
        self._heard: List[str] = []
        self._said: List[str] = []

    def watch(self, track: rtc.RemoteVideoTrack) -> None:
        """The newest video is the one the model sees: a screen shared after
        the camera replaces it until it ends."""
        self.video = track

    # purpleume:excerpt start
    async def hear(self, track: rtc.RemoteAudioTrack) -> None:
        """The user's microphone, 16 kHz PCM, in pieces of 100 ms."""
        stream = track.stream(IN_RATE)
        batch = bytearray()
        try:
            async for chunk in stream:
                batch += chunk.data
                if len(batch) >= SEND_EVERY * IN_RATE * 2 and self.session is not None:
                    await self.session.send_audio(bytes(batch))
                    batch.clear()
        finally:
            stream.close()

    async def look(self, track: rtc.RemoteVideoTrack) -> None:
        """About one frame a second of the newest video, as JPEG."""
        stream = track.stream()
        last = 0.0
        try:
            async for frame in stream:
                now = time.monotonic()
                if track is not self.video or self.session is None or now - last < 1 / self.config.frames_per_second:
                    continue
                last = now
                picture = await asyncio.to_thread(jpeg, frame.to_rgb(), frame.width, frame.height)
                await self.session.send_frame(picture)
        finally:
            stream.close()
            if self.video is track:
                self.video = None

    # purpleume:excerpt end

    async def answer(self, event: Event) -> None:
        """Gemini's voice to the room, and the captions of both sides."""
        if event.interrupted:
            self.voice.clear()  # the user talked over the answer: stop speaking
        if event.audio:
            if not self._speaking:
                self._speaking = True
                await self._send(lambda: rtc.send_agent_state(self.room, "speaking"))
            await self.voice.push(event.audio)
        if event.heard:
            self._heard.append(event.heard)
            await self._caption("q", self._heard, final=False)
        if event.said:
            self._said.append(event.said)
            await self._caption("a", self._said, final=False)
        if event.turn_complete:
            await self._caption("q", self._heard, final=True)
            await self._caption("a", self._said, final=True)
            self._turn, self._heard, self._said, self._speaking = self._turn + 1, [], [], False
            await self._send(lambda: rtc.send_agent_state(self.room, "listening"))

    async def _caption(self, side: str, pieces: List[str], final: bool) -> None:
        text = "".join(pieces).strip()
        if not text:
            return
        speaker = None if side == "a" else self._user()
        await self._send(lambda: rtc.send_transcript(self.room, text[:1000], segment="%s-%d" % (side, self._turn),
                                                     final=final, speaker=speaker))

    def _user(self) -> Optional[str]:
        others = self.room.participants
        return others[0].identity if others else None

    async def _send(self, sending: Callable[[], Awaitable[object]]) -> None:
        """Tried again while the message connection opens: right after
        joining it can still answer not_connected."""
        for attempt in range(5):
            try:
                await sending()
                return
            except rtc.RTCError as e:
                if e.code != "not_connected" or attempt == 4:
                    log.debug("message not sent: %s", e.code)
                    return
                await asyncio.sleep(0.5)

    async def converse(self, open_session: Callable[[GeminiConfig], Awaitable[Session]] = Session.open) -> None:
        """Keeps a session open while the user is there. A session that the
        server ends (time limit, goAway) is replaced by a new one; three
        sessions in a row that end within seconds stop the agent."""
        short = 0
        while short < 3:
            opened = time.monotonic()
            self.session = await open_session(self.config.gemini)
            log.info("Gemini session open")
            await self._send(lambda: rtc.send_agent_state(self.room, "listening"))
            try:
                async for event in self.session.events():
                    await self.answer(event)
                log.info("Gemini session closed: %s", self.session.close_reason or "no reason")
            finally:
                session, self.session = self.session, None
                await session.close()
            self._heard, self._said, self._speaking = [], [], False
            short = short + 1 if time.monotonic() - opened < 5 else 0
            await asyncio.sleep(1)
        raise RuntimeError("Gemini ended three sessions right after opening them")


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when the agent has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    agent: Optional[Agent] = None
    early: List[Union[rtc.RemoteAudioTrack, rtc.RemoteVideoTrack]] = []
    tasks: "set[asyncio.Task[None]]" = set()

    def start(track: Union[rtc.RemoteAudioTrack, rtc.RemoteVideoTrack]) -> None:
        assert agent is not None
        if isinstance(track, rtc.RemoteVideoTrack):
            log.info("watching the %s of %s", track.publication.source, track.participant.identity)
            agent.watch(track)
            # The middle layer of a camera sent in several sizes (640x360 of
            # 1280x720) is enough for a model that gets frames of 768 pixels.
            track.publication.set_quality("medium")
            task = asyncio.create_task(agent.look(track))
        else:
            log.info("listening to %s", track.participant.identity)
            task = asyncio.create_task(agent.hear(track))
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed):
            track = event.track
            if isinstance(track, rtc.RemoteVideoTrack) or event.publication.source == "microphone":
                start(track) if agent is not None else early.append(track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    room = await rtc.connect(await mint(), subscribe="all", messages=True, on_event=on_event, get_token=mint)
    log.info("joined %s, answers from %s", room_name, config.gemini.model)
    async with room:
        voice = rtc.AudioSource(OUT_RATE)  # Gemini speaks 24 kHz PCM
        await room.publish(voice)
        agent = Agent(room, voice, config)
        for track in early:
            start(track)

        async def converse() -> None:
            try:
                await agent.converse()
            except Exception as e:
                log.error("no Gemini session: %s", e)

        talking = asyncio.create_task(converse())
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            for task in [talking, *tasks]:
                task.cancel()
            await asyncio.gather(talking, *tasks, return_exceptions=True)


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
