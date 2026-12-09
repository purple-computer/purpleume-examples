"""The plumbing of the host: its messages are sent again when the room is
not ready yet, and .env is read at the start.
"""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Optional, Sequence

from purpleume import rtc

log = logging.getLogger("voice")

RATE = 24000  # Hz: what the host speaks, 16-bit mono PCM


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
