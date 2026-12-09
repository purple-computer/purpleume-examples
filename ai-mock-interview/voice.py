"""The plumbing of a voice participant: what the interviewer hears is cut
into utterances, and its messages are sent again when the room is not ready
yet. The same loudness check as python-voice-agent, with longer pauses.
"""

from __future__ import annotations

import array
import asyncio
import logging
import math
import os
from typing import Optional, Sequence, Union

from purpleume import rtc

log = logging.getLogger("voice")

RATE = 24000  # Hz: what the interviewer hears and speaks, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts 16-bit mono PCM into utterances by loudness. Feed it chunks of
    about 20 ms; it returns "start" when somebody begins to speak, the sound
    of the utterance when they have stopped, and None otherwise."""

    START = 3  # loud chunks in a row that begin an utterance
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 60.0  # seconds; a longer utterance is cut here (and goes on in the next)

    def __init__(self, rate: int, level: int, end: float = 2.0) -> None:
        # Candidates stop to think: two seconds of quiet end an utterance,
        # and the interviewer waits a little longer before it takes the answer.
        self.rate, self.level, self.end = rate, level, end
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
        if self._quiet < self.end and len(self._sound) < self.LONGEST * self.rate * 2:
            return None
        self._talking, self._loud = False, 0
        sound, spoken = bytes(self._sound), self._spoken
        self._sound.clear()
        if spoken < self.SHORTEST:
            return b""  # a click or a cough
        keep = len(sound) - int(max(0.0, self._quiet - 0.2) * self.rate) * 2
        return sound[: keep - keep % 2]

    def finish(self) -> bytes:
        """Ends the utterance now, when the candidate said they are done.
        Returns its sound, or b"" when nobody was talking."""
        if not self._talking:
            return b""
        self._talking, self._loud = False, 0
        sound, spoken = bytes(self._sound), self._spoken
        self._sound.clear()
        return sound if spoken >= self.SHORTEST else b""


async def send(room: rtc.Room, payload: str, topic: str, to: Optional[Sequence[str]] = None) -> bool:
    """Sends a room message. Right after joining, messages may not be open yet
    (not_connected): it tries again for up to three seconds."""
    for attempt in range(10):
        try:
            await room.send_message(payload, topic=topic, to=to)
            return True
        except rtc.RTCError as e:
            if e.code != "not_connected" or room.state == "disconnected" or attempt == 9:
                log.info("message on %s not sent: %s", topic, e.code)
                return False
            await asyncio.sleep(0.3)
    return False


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
