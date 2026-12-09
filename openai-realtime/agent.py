"""The OpenAI Realtime API as a participant of a purpleUMe room.

    python agent.py [room]

It joins the room, streams the caller's microphone into a Realtime session
(realtime.py) and plays the session's spoken answers into the room as its own
microphone track. server.py starts one for every call of its page; run this
file on its own to send the agent into a room of your own application.
"""

from __future__ import annotations

import asyncio
import base64
import logging
import os
import sys
from dataclasses import dataclass
from typing import Any, Awaitable, Dict, List, Optional

from purpleume import AccessToken, Grants, ValidationError, rtc

from realtime import RATE, Realtime, RealtimeConfig

log = logging.getLogger("agent")

IDENTITY = "agent"
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves
SEND_EVERY = 0.1  # seconds of the caller's audio in one input_audio_buffer.append

# The GA names of the Realtime events, and the names of the beta for servers that still use them.
AUDIO_DELTA = ("response.output_audio.delta", "response.audio.delta")
TEXT_DELTA = ("response.output_audio_transcript.delta", "response.audio_transcript.delta")
TEXT_DONE = ("response.output_audio_transcript.done", "response.audio_transcript.done")
SENTENCE_ENDS = (".", "!", "?", "。", "！", "？")


@dataclass(frozen=True)
class Config:
    api_secret: str
    realtime: RealtimeConfig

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
        return cls(api_secret=secret, realtime=RealtimeConfig.from_env(env))


class Bridge:
    """Carries the caller's audio into the Realtime session and the session's
    events back into the room: the voice, the captions and the agent state."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, session: Realtime) -> None:
        self.room, self.voice, self.session = room, voice, session
        self.tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()
        self.caller: Optional[str] = None
        self._item: Optional[str] = None  # the answer that is being spoken
        self._pushed = 0.0  # seconds of it pushed into the room
        self._words = ""  # its words so far
        self._segment = ""
        self._segments = 0
        self._finishing: Optional[asyncio.Task[None]] = None

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        self.tracks.put_nowait(track)

    async def send_audio(self) -> None:
        """The caller's microphone, 100 ms at a time, into the session."""
        while True:
            track = await self.tracks.get()
            if track.ended:
                continue
            self.caller = track.participant.identity
            log.info("listening to %s", self.caller)
            await self._state("listening")
            pending = bytearray()
            stream = track.stream(RATE)
            try:
                async for chunk in stream:
                    pending += chunk.data
                    if len(pending) >= int(RATE * SEND_EVERY) * 2:
                        await self.session.append(bytes(pending))
                        pending.clear()
            finally:
                stream.close()

    async def receive(self) -> None:
        async for event in self.session.events():
            await self.handle(event)

    # purpleume:excerpt start
    async def handle(self, event: Dict[str, Any]) -> None:
        kind = event.get("type")
        if kind == "input_audio_buffer.speech_started":
            await self._interrupt()  # the caller talks over the answer
            await self._state("listening")
        elif kind == "input_audio_buffer.speech_stopped":
            await self._state("thinking")
        elif kind == "conversation.item.input_audio_transcription.completed":
            text = str(event.get("transcript") or "").strip()
            if text:
                await self._transcript(text, self.caller, self._next_segment(), final=True)
        elif kind in AUDIO_DELTA:
            await self._begin(event.get("item_id"))
            pcm = base64.b64decode(event.get("delta") or "")
            self._pushed += len(pcm) / 2 / RATE
            await self.voice.push(pcm)  # queued: the SDK sends it in real time
        elif kind in TEXT_DELTA:
            await self._begin(event.get("item_id"))
            self._words += str(event.get("delta") or "")
            if self._words.rstrip().endswith(SENTENCE_ENDS):
                await self._transcript(self._words.strip(), None, self._segment, final=False)
        elif kind in TEXT_DONE:
            self._words = str(event.get("transcript") or self._words)
            await self._transcript(self._words.strip(), None, self._segment, final=True)
        elif kind == "response.done" and self._item is not None:
            self._finishing = asyncio.create_task(self._finish(self._item))
        elif kind == "error":
            error = event.get("error") or {}
            log.error("realtime error: %s %s", error.get("code"), error.get("message"))

    async def _interrupt(self) -> None:
        if self._item is not None and self.voice.queued > 0:
            dropped = self.voice.clear()  # what was not played yet
            await self.session.truncate(self._item, round((self._pushed - dropped) * 1000))
            log.info("interrupted, %.1f seconds not spoken", dropped)
        self._item = None
    # purpleume:excerpt end

    async def _begin(self, item: object) -> None:
        if isinstance(item, str) and item != self._item:
            self._item, self._pushed, self._words, self._segment = item, 0.0, "", self._next_segment()
            await self._state("speaking")

    async def _finish(self, item: str) -> None:
        await self.voice.drain()  # the answer has been played, or cleared
        if self._item == item:
            self._item = None
            await self._state("listening")

    # What the agent is doing and what was said, as room messages with the
    # forms the SDK documents (topics agent.state and transcript).

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    def _next_segment(self) -> str:
        self._segments += 1
        return str(self._segments)

    async def _transcript(self, text: str, speaker: Optional[str], segment: str, final: bool) -> None:
        if text:
            await self._send(rtc.send_transcript(self.room, text[:1000], segment=segment, final=final, speaker=speaker))

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Assistant",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config) -> None:
    """Opens a Realtime session, joins the room and returns when the agent has
    been alone in it for LEAVE_AFTER seconds, when the room has ended, or when
    the session has closed."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    bridge: Optional[Bridge] = None
    early: List[rtc.RemoteAudioTrack] = []

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                (bridge.offer if bridge is not None else early.append)(event.track)
        elif isinstance(event, rtc.Disconnected):
            why = event.error.reason if event.error is not None and event.error.reason else None
            log.info("left %s: %s%s", room_name, event.reason, f" ({why})" if why else "")

    async with Realtime(config.realtime) as session:
        room = await asyncio.wait_for(
            rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint), 30)
        log.info("joined %s", room_name)
        async with room:
            # A long answer arrives faster than it is played: room for two minutes of it.
            voice = rtc.AudioSource(RATE, buffer=120.0)
            await room.publish(voice)
            bridge = Bridge(room, voice, session)
            for track in early:
                bridge.offer(track)
            sending = asyncio.create_task(bridge.send_audio())
            receiving = asyncio.create_task(bridge.receive())
            try:
                alone = 0.0
                while room.state != "disconnected" and alone < LEAVE_AFTER and not receiving.done():
                    await asyncio.sleep(1)
                    alone = alone + 1 if not room.participants else 0.0
                if receiving.done() and not receiving.cancelled() and receiving.exception() is not None:
                    log.error("the realtime session ended: %s", receiving.exception())
            finally:
                for task in (sending, receiving):
                    task.cancel()
                await asyncio.gather(sending, receiving, return_exceptions=True)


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
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1] if len(sys.argv) > 1 else "realtime-agent", config))


if __name__ == "__main__":
    main()
