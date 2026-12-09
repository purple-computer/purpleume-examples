"""A note-taker for a purpleUMe meeting: transcribes each speaker and, when the
meeting is over, writes minutes with a language model.

    python notetaker.py <room>

It joins the room as a participant called ``notes`` that publishes nothing,
receives every microphone as its own track, cuts each one into utterances
and sends each utterance to /audio/transcriptions while the meeting goes on.
Each line goes back into the room as a caption (send_transcript). When it is
stopped, has been alone for 30 seconds, or the room ends, it asks
/chat/completions for the minutes and writes transcript.txt, minutes.md and
meeting.json into NOTES_DIR/<room>-<time>/. server.py starts and stops it.
"""

from __future__ import annotations

import array
import asyncio
import datetime as dt
import json
import logging
import math
import os
import re
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Awaitable, Callable, Dict, List, Optional, Set

from purpleume import AccessToken, Grants, ValidationError, rtc

from ai import AI, AIConfig

log = logging.getLogger("notetaker")

IDENTITY = "notes"
RATE = 16000  # Hz: what speech-to-text models take, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
LEAVE_AFTER = 30.0  # seconds alone in the room before the note-taker leaves
MAX_PROMPT = 24000  # characters of transcript in one request; longer meetings go in parts
MAX_MESSAGE = 4000  # bytes of the minutes sent into the room (a message holds 4,096)
RESOLUTIONS = ("audio", "720p", "1080p")

PROMPT = (
    "You write the minutes of a meeting from its transcript. Write in the language of the meeting, in Markdown, "
    "with these sections: ## Summary (three to five sentences), ## Decisions, ## Action items (who does what, "
    "and by when if it was said), ## Open questions. Write only what the transcript says. After each decision "
    "and action item, put the time of the line it comes from, like [12:34], so readers can check it."
)
PART_PROMPT = (
    "You take notes of one part of a long meeting. List what was said, decided and agreed, each point with the "
    "speaker's name and the time of its line, like [12:34]. Write only what the transcript says."
)


@dataclass(frozen=True)
class Config:
    api_secret: str
    ai: AIConfig
    notes_dir: str = "notes"
    prompt: str = PROMPT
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
            level = int(env.get("NOTES_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("NOTES_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("NOTES_VAD_LEVEL must be between 1 and 32767")
        resolution = env.get("MAX_RESOLUTION") or "720p"
        if resolution not in RESOLUTIONS:
            raise ValueError("MAX_RESOLUTION must be audio, 720p or 1080p")
        return cls(api_secret=secret, ai=AIConfig.from_env(env), notes_dir=env.get("NOTES_DIR") or "notes",
                   prompt=env.get("NOTES_PROMPT") or PROMPT, level=level, max_resolution=resolution)


def mint_token(tokens: AccessToken, room: str, max_resolution: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Notes",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution=max_resolution,  # the same value as the people's tokens
        # Written out: a token without grants allows everything. The
        # note-taker listens and sends messages; it publishes nothing.
        grants=Grants(publish=False, subscribe=True, message=True),
    )


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts one speaker's 16-bit mono PCM into utterances by loudness. Feed it
    chunks of about 20 ms; it returns the sound of an utterance when the
    speaker pauses, b"" for a sound too short to be speech, None otherwise."""

    START = 3  # loud chunks in a row that begin an utterance
    END = 0.8  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 30.0  # seconds; a longer utterance is cut here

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
        return sound if spoken >= self.SHORTEST else b""


@dataclass
class Line:
    at: float  # seconds since the note-taker joined
    speaker: str
    text: str


def mmss(seconds: float) -> str:
    s = max(0, int(seconds))
    return "%02d:%02d" % (s // 60, s % 60) if s < 3600 else "%d:%02d:%02d" % (s // 3600, s // 60 % 60, s % 60)


def transcript_text(lines: List[Line]) -> str:
    """The lines of every speaker in the order they were said: "[mm:ss] Name: text"."""
    return "".join("[%s] %s: %s\n" % (mmss(l.at), l.speaker, l.text) for l in sorted(lines, key=lambda l: l.at))


def parts(transcript: str, limit: int = MAX_PROMPT) -> List[str]:
    """The transcript cut into pieces of whole lines, each up to ``limit`` characters."""
    out: List[str] = []
    current = ""
    for line in transcript.splitlines(keepends=True):
        if current and len(current) + len(line) > limit:
            out.append(current)
            current = ""
        current += line[:limit]
    return out + ([current] if current else [])


async def write_minutes(ai: AI, transcript: str, prompt: str = PROMPT) -> str:
    """One request for a meeting that fits; for a longer one, notes of each
    part first and the minutes from those notes."""
    pieces = parts(transcript)
    if len(pieces) <= 1:
        return await ai.chat(prompt, "Transcript:\n\n" + transcript)
    notes = [await ai.chat(PART_PROMPT, "Part %d of %d of the transcript:\n\n%s" % (i + 1, len(pieces), p))
             for i, p in enumerate(pieces)]
    return await ai.chat(prompt, "Notes of the parts of the meeting, in order:\n\n" + "\n\n".join(notes))


def clip_utf8(text: str, limit: int) -> str:
    data = text.encode("utf-8")
    return text if len(data) <= limit else data[:limit].decode("utf-8", "ignore")


@dataclass
class Meeting:
    """What the note-taker heard in one room."""

    room: str
    folder: Path
    started: float = field(default_factory=time.monotonic)
    lines: List[Line] = field(default_factory=list)
    speakers: Set[str] = field(default_factory=set)
    pending: Set["asyncio.Task[None]"] = field(default_factory=set)

    def save(self, status: str, **extra: object) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        info = {"room": self.room, "status": status, "speakers": sorted(self.speakers), "lines": len(self.lines), **extra}
        (self.folder / "meeting.json").write_text(json.dumps(info, indent=2), encoding="utf-8")


async def send_again(send: Callable[[], Awaitable[object]], what: str) -> bool:
    """Tried again while the message connection opens: right after joining
    it can still answer not_connected."""
    for attempt in range(5):
        try:
            await send()
            return True
        except rtc.RTCError as e:
            if e.code != "not_connected" or attempt == 4:
                log.warning("%s not sent: %s", what, e.code)
                return False
            await asyncio.sleep(0.5)
    return False


class NoteTaker:
    def __init__(self, room: rtc.Room, meeting: Meeting, ai: AI, config: Config) -> None:
        self.room, self.meeting, self.ai, self.config = room, meeting, ai, config
        self._count = 0

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        """Reads one microphone until it ends; each utterance is transcribed
        in a task of its own, so the next one is not held up."""
        who = track.participant.name or track.participant.identity
        self.meeting.speakers.add(who)
        stream = track.stream(RATE)
        utterances = Utterances(self.config.level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not utterances.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from somebody who muted mid-sentence
                except StopAsyncIteration:
                    return
                sound = utterances.feed(pcm)
                if sound:
                    began = time.monotonic() - len(sound) / 2 / RATE - self.meeting.started
                    task = asyncio.create_task(self._line(began, who, track.participant.identity, sound))
                    self.meeting.pending.add(task)
                    task.add_done_callback(self.meeting.pending.discard)
        finally:
            stream.close()

    async def _line(self, at: float, who: str, identity: str, sound: bytes) -> None:
        try:
            text = await self.ai.transcribe(sound, RATE)
        except Exception as e:  # the notes go on
            log.error("no text for %s at %s: %s", who, mmss(at), e)
            return
        if not text:
            return
        self.meeting.lines.append(Line(at, who, text))
        self._count += 1
        segment = "notes-%d" % self._count
        # The same line as a caption, for the people in the meeting.
        await send_again(lambda: rtc.send_transcript(self.room, text[:1000], segment=segment, final=True, speaker=identity,
                                                     language=self.ai.config.language), "caption")

    # purpleume:excerpt start
    async def finish(self) -> Path:
        """Writes the transcript and the minutes; sends the minutes to whoever
        is still in the room on the topic ``minutes``."""
        await asyncio.gather(*list(self.meeting.pending), return_exceptions=True)  # the last utterances
        folder, transcript = self.meeting.folder, transcript_text(self.meeting.lines)
        self.meeting.save("writing")
        (folder / "transcript.txt").write_text(transcript, encoding="utf-8")
        if not transcript:
            self.meeting.save("empty")
            return folder
        try:
            minutes = await asyncio.wait_for(write_minutes(self.ai, transcript, self.config.prompt), 600)
        except Exception as e:
            self.meeting.save("failed", error=str(e)[:300] or type(e).__name__)
            raise
        (folder / "minutes.md").write_text(minutes + "\n", encoding="utf-8")
        self.meeting.save("done")
        if self.room.state == "connected" and self.room.participants:
            body = {"meeting": folder.name, "minutes": ""}
            body["minutes"] = clip_utf8(minutes, MAX_MESSAGE - len(json.dumps(body, ensure_ascii=False).encode()))
            payload = json.dumps(body, ensure_ascii=False)
            await send_again(lambda: self.room.send_message(payload, topic="minutes"), "minutes")
        log.info("minutes of %s: %s", self.meeting.room, folder / "minutes.md")
        return folder

    # purpleume:excerpt end


def meeting_folder(notes_dir: str, room: str) -> Path:
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
    return Path(notes_dir) / ("%s-%s" % (re.sub(r"[^A-Za-z0-9_.-]", "_", room), stamp))


async def run(room_name: str, config: Config, ai: Optional[AI] = None, stop: Optional[asyncio.Event] = None) -> Path:
    """Joins the room, takes notes until ``stop`` is set, the note-taker has
    been alone for LEAVE_AFTER seconds or the room has ended, and returns the
    folder with the transcript and the minutes."""
    tokens = AccessToken(config.api_secret)
    ai = ai or AI(config.ai)
    stop = stop or asyncio.Event()
    meeting = Meeting(room_name, meeting_folder(config.notes_dir, room_name))
    listeners: Set["asyncio.Task[None]"] = set()
    taker: Optional[NoteTaker] = None
    early: List[rtc.RemoteAudioTrack] = []

    async def mint() -> str:
        return mint_token(tokens, room_name, config.max_resolution)

    def start(track: rtc.RemoteAudioTrack) -> None:
        assert taker is not None
        log.info("listening to %s", track.participant.identity)
        task = asyncio.create_task(taker.listen(track))
        listeners.add(task)
        task.add_done_callback(listeners.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                start(event.track) if taker is not None else early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    log.info("taking notes in %s", room_name)
    meeting.started = time.monotonic()
    meeting.save("listening")
    try:
        async with room:
            taker = NoteTaker(room, meeting, ai, config)
            for track in early:
                start(track)
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER and not stop.is_set():
                try:
                    await asyncio.wait_for(stop.wait(), 1)
                except asyncio.TimeoutError:
                    pass
                alone = alone + 1 if not room.participants else 0.0
            for task in list(listeners):
                task.cancel()
            await asyncio.gather(*listeners, return_exceptions=True)
            return await taker.finish()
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
    if len(sys.argv) != 2:
        sys.exit("usage: python notetaker.py <room>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    print(asyncio.run(run(sys.argv[1], config)))


if __name__ == "__main__":
    main()
