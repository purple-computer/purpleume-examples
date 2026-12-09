"""Read call stats from a Python participant in a purpleUMe room.

    python probe.py

The probe waits until somebody is in ROOM, joins it with purpleume.rtc as a
participant that only receives audio, and every few seconds turns
room.stats() into round-trip time and bitrates: one JSON line per interval
in the log, and the latest one on GET /stats. It leaves when the room has
been empty for 30 seconds. See README.md.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import signal
import sys
import time
from dataclasses import dataclass, field
from typing import Any, Dict, Optional

from purpleume import AccessToken, AsyncClient, Grants, NotFoundError, ValidationError, rtc

log = logging.getLogger("probe")

IDENTITY = "stats-probe"


@dataclass(frozen=True)
class Config:
    api_secret: str
    room: str
    every: float = 5.0  # seconds between two readings
    rtt_warn_ms: float = 300.0
    idle: float = 30.0  # seconds alone in the room before leaving
    poll: float = 5.0  # seconds between two looks at the participant list
    max_resolution: str = "720p"
    port: int = 8080

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "Config":
        """Raises ValueError with what is missing or wrong."""
        secret = env.get("PURPLEUME_API_SECRET", "")
        if not secret:
            raise ValueError("Set PURPLEUME_API_SECRET in .env (see .env.example).")
        try:
            AccessToken(secret)
        except ValidationError:
            raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        room = env.get("ROOM", "")
        if not room:
            raise ValueError("Set ROOM in .env: the room to watch.")
        try:
            every = float(env.get("STATS_EVERY") or 5)
            rtt_warn = float(env.get("RTT_WARN_MS") or 300)
        except ValueError:
            raise ValueError("STATS_EVERY and RTT_WARN_MS are numbers") from None
        if every < 1:
            raise ValueError("STATS_EVERY is 1 second or more")
        return cls(
            api_secret=secret,
            room=room,
            every=every,
            rtt_warn_ms=rtt_warn,
            max_resolution=env.get("MAX_RESOLUTION") or "720p",
            port=int(env.get("PORT") or 8080),
        )


def mint_token(cfg: Config) -> str:
    """The probe's token. The grants are written out: a token without grants
    allows everything. The probe receives and does nothing else."""
    return AccessToken(cfg.api_secret).mint(
        room=cfg.room,
        identity=IDENTITY,
        name="Stats probe",
        ttl=600,
        grants=Grants(publish=False, subscribe=True, sources=[], message=False),
        # The first participant fixes the room's maximum resolution.
        max_resolution=cfg.max_resolution,
    )


@dataclass
class Interval:
    """One interval: the difference between two readings of room.stats()."""

    at: float  # Unix seconds
    rtt_ms: Optional[float]
    recv_kbps: float
    send_kbps: float
    relayed: bool
    seconds: float

    def as_json(self, room: str) -> Dict[str, Any]:
        return {
            "at": round(self.at, 3),
            "room": room,
            "rttMs": None if self.rtt_ms is None else round(self.rtt_ms, 1),
            "recvKbps": round(self.recv_kbps, 1),
            "sendKbps": round(self.send_kbps, 1),
            "relayed": self.relayed,
            "seconds": round(self.seconds, 3),
        }


def interval(prev: Optional[tuple], cur: rtc.ConnectionStats, now: float, wall: float) -> Optional[Interval]:
    """Bitrates are 8 x the byte difference / the seconds between two readings.
    None for the first reading, and when a counter went backwards: that is a
    new connection after a reconnect."""
    if prev is None:
        return None
    before, then = prev
    seconds = now - then
    if seconds <= 0 or cur.bytes_received < before.bytes_received or cur.bytes_sent < before.bytes_sent:
        return None
    rtt = cur.round_trip_time
    return Interval(
        at=wall,
        rtt_ms=None if rtt is None else rtt * 1000,
        recv_kbps=(cur.bytes_received - before.bytes_received) * 8 / seconds / 1000,
        send_kbps=(cur.bytes_sent - before.bytes_sent) * 8 / seconds / 1000,
        relayed=cur.relayed,
        seconds=seconds,
    )


@dataclass
class Probe:
    cfg: Config
    prev: Optional[tuple] = None  # (ConnectionStats, monotonic time)
    last: Optional[Interval] = None
    lines: list = field(default_factory=list)  # for the tests

    def reset(self) -> None:
        self.prev = None

    # purpleume:excerpt start
    async def watch(self, room: rtc.Room) -> None:
        """Reads room.stats() every interval, in a task of its own, so a slow
        model call in an agent does not delay it. ConnectionStats holds
        relayed, round_trip_time in seconds (None before it is measured) and
        bytes_sent / bytes_received since the connection started."""
        while True:
            stats = await room.stats()  # None while there is no connection
            if stats is not None:
                now = time.monotonic()
                iv = interval(self.prev, stats, now, time.time())
                self.prev = (stats, now)
                if iv is not None:
                    self.last = iv
                    line = json.dumps(iv.as_json(self.cfg.room))
                    self.lines.append(line)
                    print(line, flush=True)
                    if iv.rtt_ms is not None and iv.rtt_ms > self.cfg.rtt_warn_ms:
                        log.warning("round-trip time %.0f ms in %s", iv.rtt_ms, self.cfg.room)
            await asyncio.sleep(self.cfg.every)

    async def on_event(self, room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.Reconnecting):
            log.info("reconnecting (attempt %s)", event.attempt)
        elif isinstance(event, rtc.Reconnected):
            log.info("reconnected: starting the intervals again")
            self.reset()  # no interval across two connections
        elif isinstance(event, rtc.TrackSubscribed):
            log.info("receiving %s of %s", event.publication.source, event.participant.identity)
    # purpleume:excerpt end


async def others_in_room(client: AsyncClient, room: str) -> int:
    """The participants other than the probe. A room that is not open is not found."""
    n = 0
    try:
        async for p in client.participants.list_all(room):
            if p.identity != IDENTITY:
                n += 1
    except NotFoundError:
        return 0
    return n


async def session(cfg: Config, probe: Probe) -> None:
    """Joins, reads the stats until everybody else has gone, and leaves."""

    async def get_token() -> str:
        return mint_token(cfg)

    room = await rtc.connect(mint_token(cfg), subscribe="audio", on_event=probe.on_event, get_token=get_token)
    log.info("in room %s as %s", room.name, IDENTITY)
    task = asyncio.create_task(probe.watch(room))
    try:
        alone_since = time.monotonic()
        while room.state != "disconnected":
            await asyncio.sleep(1)
            if room.participants:
                alone_since = time.monotonic()
            elif time.monotonic() - alone_since >= cfg.idle:
                log.info("nobody else has been in the room for %.0f s", cfg.idle)
                break
    finally:
        task.cancel()  # before leaving the room
        await room.close()
        probe.reset()
        probe.last = None


async def run(cfg: Config, probe: Probe) -> None:
    async with AsyncClient(cfg.api_secret) as client:
        while True:
            try:
                if await others_in_room(client, cfg.room) > 0:
                    await session(cfg, probe)
            except Exception as e:  # keep going: the next look tries again
                log.warning("%s: %s", type(e).__name__, e)
                await asyncio.sleep(10)
            await asyncio.sleep(cfg.poll)


# --- GET /healthz and GET /stats, with asyncio only ---------------------------


def respond(path: str, probe: Optional[Probe], room: str) -> tuple:
    if path == "/healthz":
        return 200, b"ok\n", "text/plain; charset=utf-8"
    if path == "/stats":
        last = probe.last.as_json(room) if probe and probe.last else None
        return 200, json.dumps({"room": room, "last": last}).encode(), "application/json"
    return 404, b"not found\n", "text/plain; charset=utf-8"


async def serve(port: int, probe: Optional[Probe], room: str) -> asyncio.base_events.Server:
    async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            request = await asyncio.wait_for(reader.readline(), 10)
            while (await asyncio.wait_for(reader.readline(), 10)) not in (b"\r\n", b"\n", b""):
                pass  # the headers are not needed
            parts = request.decode("latin-1").split()
            path = parts[1].split("?")[0] if len(parts) >= 2 and parts[0] == "GET" else ""
            status, body, ctype = respond(path, probe, room)
            head = "HTTP/1.1 %d %s\r\nContent-Type: %s\r\nContent-Length: %d\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n" % (
                status, "OK" if status == 200 else "Not Found", ctype, len(body))
            writer.write(head.encode() + body)
            await writer.drain()
        except (asyncio.TimeoutError, ConnectionError):
            pass
        finally:
            writer.close()

    return await asyncio.start_server(handle, "0.0.0.0", port)


def load_dotenv(path: str = ".env") -> None:
    """Sets the variables of a .env file that are not set already."""
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                key, sep, value = line.strip().partition("=")
                if sep and not key.startswith("#"):
                    os.environ.setdefault(key.strip(), value.strip().strip("\"'"))
    except FileNotFoundError:
        pass


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", stream=sys.stderr)
    logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per REST request otherwise
    load_dotenv()
    port = int(os.environ.get("PORT") or 8080)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop.set)
        except (NotImplementedError, RuntimeError):
            pass  # Windows: Ctrl+C ends asyncio.run instead
    try:
        cfg = Config.from_env(dict(os.environ))
    except ValueError as e:
        # Keep answering /healthz so that the platform shows the service,
        # and say in the log what is missing.
        log.error("%s", e)
        server = await serve(port, None, os.environ.get("ROOM", ""))
        await stop.wait()
        server.close()
        return
    probe = Probe(cfg)
    server = await serve(cfg.port, probe, cfg.room)
    log.info("listening on http://localhost:%d (/stats); waiting for somebody in %s", cfg.port, cfg.room)
    worker = asyncio.create_task(run(cfg, probe))
    await stop.wait()
    worker.cancel()
    server.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
