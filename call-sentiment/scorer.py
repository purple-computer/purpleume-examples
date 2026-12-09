"""Follows the tone of a support call from its transcript.

    python scorer.py <ticket>

The scorer joins the call's room as a participant that publishes nothing and
hears the customer and the support agent on their own tracks. It cuts each
track into turns, transcribes them, and scores every customer turn as calm,
frustrated or pleased with a language model. The lines and the scores go to
the staff in the room only (messages with ``to``), never to the customer.
When the call ends, the timeline is written to TIMELINE_DIR/<room>.json.
server.py starts one for every call; run this file on its own for a room of
your own application.
"""

from __future__ import annotations

import array
import asyncio
import json
import logging
import math
import os
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Awaitable, Callable, Dict, List, Optional, Set

from purpleume import AccessToken, Grants, ValidationError, rtc

from tone import Tone, ToneConfig, Trend

log = logging.getLogger("scorer")

IDENTITY = "tone-scorer"
RATE = 16000  # Hz: what the scorer hears, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
LEAVE_AFTER = 30.0  # seconds alone in the room before the scorer leaves
CONTEXT = 6  # lines of the call the model sees with each customer turn
TOPIC = "tone"
STAFF = ("agent-", "supervisor-")  # identity prefixes of who may see the scores


def is_staff(identity: str) -> bool:
    return identity.startswith(STAFF)


def room_for(ticket: str) -> str:
    return "ticket-" + ticket


@dataclass(frozen=True)
class Config:
    api_secret: str
    tone: ToneConfig
    timeline_dir: str = "timelines"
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
            level = int(env.get("SCORER_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("SCORER_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("SCORER_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, tone=ToneConfig.from_env(env),
                   timeline_dir=env.get("TIMELINE_DIR") or "timelines", level=level)


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Tone scorer",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # the same voice-only room as the people's tokens
        # Written out: a token without grants allows everything. The scorer
        # listens and sends messages; it publishes nothing.
        grants=Grants(publish=False, subscribe=True, message=True),
    )


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Turns:
    """Cuts 16-bit mono PCM into turns by loudness. Feed it chunks of about
    20 ms; it returns the sound of a turn when the speaker has stopped."""

    START = 3  # loud chunks in a row that begin a turn
    END = 0.8  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.4  # seconds of speech; anything shorter is dropped
    LONGEST = 20.0  # seconds; a longer turn is cut here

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

    def feed(self, pcm: bytes) -> Optional[bytes]:
        seconds = len(pcm) / 2 / self.rate
        loud = rms(pcm) >= self.level
        self._sound += pcm
        if not self._talking:
            self._loud = self._loud + 1 if loud else 0
            del self._sound[: max(0, len(self._sound) - int(self.BEFORE * self.rate) * 2)]
            if self._loud >= self.START:
                self._talking, self._quiet, self._spoken = True, 0.0, self._loud * seconds
            return None
        self._quiet = 0.0 if loud else self._quiet + seconds
        self._spoken += seconds if loud else 0.0
        if self._quiet < self.END and len(self._sound) < self.LONGEST * self.rate * 2:
            return None
        self._talking, self._loud = False, 0
        sound, spoken = bytes(self._sound), self._spoken
        self._sound.clear()
        return sound if spoken >= self.SHORTEST else None


class Call:
    """The lines of one call, the customer's tone, and who receives them."""

    def __init__(self, room: rtc.Room, tone: Tone) -> None:
        self.room, self.tone = room, tone
        self.lines: List[str] = []
        self._pending: Set["asyncio.Task[None]"] = set()
        self.timeline: List[Dict[str, object]] = []
        self.trend = Trend()
        self._turns = 0

    def staff(self) -> List[str]:
        """Support agents and supervisors in the room now (at most 16 for ``to``)."""
        return [p.identity for p in self.room.participants if is_staff(p.identity)][:16]

    # purpleume:excerpt start
    async def turn(self, speaker: str, text: str) -> None:
        """One turn of the call; a customer turn is scored."""
        customer = not is_staff(speaker)
        self.lines.append(("CUSTOMER: " if customer else "AGENT: ") + text)
        self._turns += 1
        staff = self.staff()
        if staff:  # the customer never receives the transcript or the scores
            await self._send(lambda: rtc.send_transcript(self.room, text[:1000], segment=str(self._turns),
                                                         final=True, speaker=speaker, to=staff))
        if not customer:
            return
        score = await self.tone.score(self.lines[-CONTEXT:])
        average = self.trend.add(score.score)
        entry = {"turn": self._turns, "at": round(time.time()), "speaker": speaker, "text": text,
                 "label": score.label, "score": score.score, "average": average,
                 "reason": score.reason, "alert": self.trend.alert}
        self.timeline.append(entry)
        log.info("%s %+.2f (average %+.2f): %s", score.label, score.score, average, score.reason)
        staff = self.staff()
        if staff:
            await self._send(lambda: self.room.send_message(json.dumps(entry), topic=TOPIC, to=staff))

    # purpleume:excerpt end

    async def _send(self, sending: Callable[[], Awaitable[object]]) -> None:
        """Tried again while the message connection opens: right after
        joining it can still answer not_connected."""
        for attempt in range(5):
            try:
                await sending()
                return
            except rtc.RTCError as e:
                if e.code != "not_connected" or attempt == 4:
                    log.warning("message not sent: %s", e.code)
                    return
                await asyncio.sleep(0.5)

    async def listen(self, track: rtc.RemoteAudioTrack, level: int) -> None:
        """Turns of one track until it ends."""
        speaker = track.participant.identity
        stream = track.stream(RATE)
        turns = Turns(level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not turns.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from somebody who muted mid-turn
                except StopAsyncIteration:
                    return
                heard = turns.feed(pcm)
                if heard:
                    task = asyncio.create_task(self._heard(speaker, heard))
                    self._pending.add(task)
                    task.add_done_callback(self._pending.discard)
        finally:
            stream.close()

    async def _heard(self, speaker: str, sound: bytes) -> None:
        try:
            text = await self.tone.transcribe(sound, RATE)
            if text:
                await self.turn(speaker, text)
        except Exception as e:  # the call goes on
            log.error("no score for a turn of %s: %s", speaker, e)


def save_timeline(directory: str, room: str, timeline: List[Dict[str, object]]) -> Optional[Path]:
    if not timeline:
        return None
    path = Path(directory) / (room + ".json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(timeline, ensure_ascii=False, indent=1), encoding="utf-8")
    return path


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when the scorer has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended. Then saves the timeline."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    tasks: Set["asyncio.Task[None]"] = set()
    call: Optional[Call] = None
    early: List[rtc.RemoteAudioTrack] = []

    def start(track: rtc.RemoteAudioTrack) -> None:
        assert call is not None
        log.info("listening to %s", track.participant.identity)
        task = asyncio.create_task(call.listen(track, config.level))
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                start(event.track) if call is not None else early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    tone = Tone(config.tone)
    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    log.info("joined %s, scores from %s", room_name, config.tone.chat_model)
    try:
        async with room:
            call = Call(room, tone)
            for track in early:
                start(track)
            alone = 0.0
            try:
                while room.state != "disconnected" and alone < LEAVE_AFTER:
                    await asyncio.sleep(1)
                    alone = alone + 1 if not room.participants else 0.0
            finally:
                for task in list(tasks):
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
    finally:
        await tone.close()
        if call is not None:
            saved = save_timeline(config.timeline_dir, room_name, call.timeline)
            if saved:
                log.info("timeline of %s saved to %s", room_name, saved)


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
        sys.exit("usage: python scorer.py <ticket>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(room_for(sys.argv[1]), config))


if __name__ == "__main__":
    main()
