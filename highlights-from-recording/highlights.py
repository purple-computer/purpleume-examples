"""Record a purpleUMe room from a Python participant, then find its highlights
and cut clips.

    python highlights.py <room>          join, record, then cut the clips
    python highlights.py --file <path>   the same for a recording you have

In a room, it joins as a participant called ``highlights`` that publishes
nothing, and writes each microphone to a WAV file of its own (16-bit mono,
16 kHz), all starting at the same moment so their times line up. When it is
stopped, has been alone for 30 seconds, or the room ends, it leaves and
clips.find_highlights() transcribes the tracks, asks a chat model for the
highlights and cuts the clips into HIGHLIGHTS_DIR/<room>-<time>/clips/.
If people are still in the room, they get the list as a message.
server.py starts and stops it.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import os
import re
import sys
import time
import wave
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

import av
from purpleume import AccessToken, AsyncClient, Grants, NotFoundError, PurpleumeError, ValidationError, rtc

from ai import AI, AIConfig
from clips import RATE, Track, find_highlights

log = logging.getLogger("highlights")

IDENTITY = "highlights"
TOPIC = "highlights"
LEAVE_AFTER = 30.0  # seconds alone in the room before it leaves
LATE = 0.2  # seconds a track may fall behind the clock before silence is filled in
MAX_MESSAGE = 4000  # bytes of the list sent into the room (a message holds 4,096)
RESOLUTIONS = ("audio", "720p", "1080p")


@dataclass(frozen=True)
class Config:
    api_secret: str
    ai: AIConfig
    out_dir: str = "highlights"
    count: int = 3  # clips per recording
    before: float = 5.0  # seconds of a clip before the line
    after: float = 5.0  # and after it
    max_resolution: str = "720p"

    @classmethod
    def from_env(cls, env: Dict[str, str], need_secret: bool = True) -> "Config":
        """Raises ValueError with what is missing or wrong."""
        secret = env.get("PURPLEUME_API_SECRET", "")
        if need_secret:
            if not secret:
                raise ValueError("Set PURPLEUME_API_SECRET (see .env.example).")
            try:
                AccessToken(secret)
            except ValidationError:
                raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        try:
            count = int(env.get("HIGHLIGHTS_COUNT") or 3)
            before = float(env.get("CLIP_BEFORE") or 5)
            after = float(env.get("CLIP_AFTER") or 5)
        except ValueError:
            raise ValueError("HIGHLIGHTS_COUNT, CLIP_BEFORE and CLIP_AFTER are numbers") from None
        if not 1 <= count <= 20 or not 0 <= before <= 120 or not 0 <= after <= 120:
            raise ValueError("HIGHLIGHTS_COUNT is 1 to 20; CLIP_BEFORE and CLIP_AFTER are 0 to 120 seconds")
        resolution = env.get("MAX_RESOLUTION") or "720p"
        if resolution not in RESOLUTIONS:
            raise ValueError("MAX_RESOLUTION must be audio, 720p or 1080p")
        return cls(api_secret=secret, ai=AIConfig.from_env(env), out_dir=env.get("HIGHLIGHTS_DIR") or "highlights",
                   count=count, before=before, after=after, max_resolution=resolution)


def mint_token(tokens: AccessToken, room: str, max_resolution: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Recorder",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution=max_resolution,  # the same value as the people's tokens
        # Written out: a token without grants allows everything. The
        # recorder only receives; the list goes out through the REST API.
        grants=Grants(publish=False, subscribe=True, sources=[], message=False),
    )


class TrackWriter:
    """One speaker's WAV file on the recording's timeline: what arrives is
    written where it belongs, and silence fills the time nothing arrived
    (before the first word, while muted, after a rejoin)."""

    def __init__(self, path: Path, started: float) -> None:
        self.path, self.started = path, started
        self.wav = wave.open(str(path), "wb")
        self.wav.setnchannels(1)
        self.wav.setsampwidth(2)
        self.wav.setframerate(RATE)
        self.written = 0  # samples

    def write(self, pcm: bytes, now: float) -> None:
        begins = int((now - self.started) * RATE) - len(pcm) // 2  # where this chunk starts on the timeline
        if begins - self.written > LATE * RATE:
            self.wav.writeframes(bytes((begins - self.written) * 2))
            self.written = begins
        self.wav.writeframes(pcm)
        self.written += len(pcm) // 2

    def close(self) -> None:
        self.wav.close()


class Recorder:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.started = time.monotonic()
        self.writers: Dict[str, TrackWriter] = {}  # by identity: a rejoin goes on in the same file
        self.tracks: List[Track] = []
        self.tasks: Set["asyncio.Task[None]"] = set()

    def writer(self, identity: str, name: str) -> TrackWriter:
        if identity not in self.writers:
            file = "%02d-%s.wav" % (len(self.tracks) + 1, re.sub(r"[^A-Za-z0-9_.-]", "_", identity)[:40])
            self.writers[identity] = TrackWriter(self.folder / file, self.started)
            self.tracks.append(Track(identity, name or identity, file))
        return self.writers[identity]

    # purpleume:excerpt start
    async def record(self, track: rtc.RemoteAudioTrack) -> None:
        """Writes one microphone until the track ends."""
        who = track.participant
        out = self.writer(who.identity, who.name)
        stream = track.stream(RATE)  # 16-bit mono PCM at 16 kHz
        try:
            async for chunk in stream:
                out.write(chunk.data, time.monotonic())
        finally:
            stream.close()

    def on_event(self, room: rtc.Room, event: rtc.Event) -> None:
        # Each microphone arrives as its own track: one file per speaker.
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                log.info("recording %s", event.track.participant.identity)
                task = asyncio.get_running_loop().create_task(self.record(event.track))
                self.tasks.add(task)
                task.add_done_callback(self.tasks.discard)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room.name, event.reason)

    # purpleume:excerpt end

    async def close(self) -> None:
        """Waits for the streams, which end with the room, and closes the files."""
        if self.tasks:
            _, late = await asyncio.wait(list(self.tasks), timeout=5)
            for task in late:
                task.cancel()
        for w in self.writers.values():
            w.close()
        (self.folder / "manifest.json").write_text(json.dumps(
            {"rate": RATE, "tracks": [asdict(t) for t in self.tracks]}, indent=2), encoding="utf-8")


def recording_folder(out_dir: str, name: str) -> Path:
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
    folder = Path(out_dir) / ("%s-%s" % (re.sub(r"[^A-Za-z0-9_.-]", "_", name)[:80], stamp))
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def save_status(folder: Path, room: str, status: str, **extra: Any) -> None:
    (folder / "status.json").write_text(json.dumps({"room": room, "status": status, **extra}, indent=2), encoding="utf-8")


def list_message(folder: Path, result: Dict[str, Any]) -> str:
    """The clips' titles and times, as many as fit in one message."""
    clips = [{k: c[k] for k in ("file", "title", "start", "end", "speaker")} for c in result["clips"]]
    for n in range(len(clips), -1, -1):
        payload = json.dumps({"recording": folder.name, "clips": clips[:n]}, ensure_ascii=False)
        if len(payload.encode()) <= MAX_MESSAGE:
            return payload
    return json.dumps({"recording": folder.name, "clips": []})


async def tell_the_room(config: Config, room: str, payload: str, http_client: Any = None) -> None:
    """The recorder has left; the list goes to whoever is still there through
    the REST API. A room that has ended answers not found. ``http_client``
    is for tests."""
    try:
        async with AsyncClient(config.api_secret, http_client=http_client) as client:
            await client.rooms.send_message(room, payload, topic=TOPIC)
    except NotFoundError:
        pass
    except PurpleumeError as e:
        log.warning("the list was not sent to %s: %s", room, e)


async def process(config: Config, ai: AI, folder: Path, room: str, tracks: List[Track]) -> Dict[str, Any]:
    save_status(folder, room, "processing")
    try:
        result = await asyncio.wait_for(find_highlights(ai, folder, tracks, config.count, config.before, config.after), 1800)
    except Exception as e:
        save_status(folder, room, "failed", error=str(e)[:300] or type(e).__name__)
        raise
    save_status(folder, room, "done", clips=len(result["clips"]))
    log.info("%d clips of %s in %s", len(result["clips"]), room, folder)
    return result


async def run(room_name: str, config: Config, ai: Optional[AI] = None, stop: Optional[asyncio.Event] = None) -> Path:
    """Records the room until ``stop`` is set, it has been alone for
    LEAVE_AFTER seconds or the room has ended; then cuts the clips."""
    tokens = AccessToken(config.api_secret)
    ai = ai or AI(config.ai)
    stop = stop or asyncio.Event()
    folder = recording_folder(config.out_dir, room_name)
    recorder = Recorder(folder)

    async def mint() -> str:
        return mint_token(tokens, room_name, config.max_resolution)

    try:
        save_status(folder, room_name, "recording")
        try:
            room = await rtc.connect(await mint(), subscribe="audio", on_event=recorder.on_event, get_token=mint)
        except rtc.RTCError as e:
            save_status(folder, room_name, "failed", error=e.code)
            raise
        log.info("recording %s into %s", room_name, folder)
        async with room:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER and not stop.is_set():
                try:
                    await asyncio.wait_for(stop.wait(), 1)
                except asyncio.TimeoutError:
                    pass
                alone = alone + 1 if not room.participants else 0.0
        await recorder.close()
        result = await process(config, ai, folder, room_name, recorder.tracks)
        if result["clips"]:
            await tell_the_room(config, room_name, list_message(folder, result))
        return folder
    finally:
        await ai.close()


def decode_file(path: str, out: Path) -> None:
    """Any audio or video file FFmpeg reads, as a 16 kHz mono WAV."""
    resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
    with av.open(path) as container, wave.open(str(out), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        for frame in container.decode(audio=0):
            for f in resampler.resample(frame):
                w.writeframes(bytes(f.planes[0])[: f.samples * 2])
        for f in resampler.resample(None):
            w.writeframes(bytes(f.planes[0])[: f.samples * 2])


async def run_file(path: str, config: Config, ai: Optional[AI] = None) -> Path:
    """The same for a recording you have: one track, the whole file."""
    ai = ai or AI(config.ai)
    folder = recording_folder(config.out_dir, Path(path).stem)
    try:
        await asyncio.to_thread(decode_file, path, folder / "01-recording.wav")
        tracks = [Track("recording", "Speaker", "01-recording.wav")]
        await process(config, ai, folder, Path(path).name, tracks)
        return folder
    finally:
        await ai.close()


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
    args = sys.argv[1:]
    if not (len(args) == 1 and not args[0].startswith("-")) and not (len(args) == 2 and args[0] == "--file"):
        sys.exit("usage: python highlights.py <room>  or  python highlights.py --file <recording>")
    try:
        config = Config.from_env(dict(os.environ), need_secret=args[0] != "--file")
    except ValueError as e:
        sys.exit(str(e))
    print(asyncio.run(run_file(args[1], config) if args[0] == "--file" else run(args[0], config)))


if __name__ == "__main__":
    main()
