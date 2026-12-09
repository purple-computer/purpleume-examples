"""Action items from a purpleUMe meeting, while it goes on.

    python action_items.py <room>

It joins the room as a participant called ``action-items`` that publishes
nothing, receives every microphone as its own track, cuts each one into
utterances and sends each utterance to /audio/transcriptions, so every line
has its speaker. Every ACTION_ITEMS_EVERY seconds with new lines, and once
more at the end, it asks /chat/completions for the action items as JSON
(task, owner, due, quote) and sends the list into the room on the topic
``action-items``. At the end it writes transcript.txt, action-items.json and
meeting.json into ACTION_ITEMS_DIR/<room>-<time>/. server.py starts and stops it.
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
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set

from purpleume import AccessToken, Grants, ValidationError, rtc

from ai import AI, AIConfig

log = logging.getLogger("action-items")

IDENTITY = "action-items"
TOPIC = "action-items"
RATE = 16000  # Hz: what speech-to-text models take, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
LEAVE_AFTER = 30.0  # seconds alone in the room before it leaves
MAX_PROMPT = 30000  # characters of transcript in one request: the most recent ones
MAX_MESSAGE = 4000  # bytes of one message (a message holds 4,096)
RESOLUTIONS = ("audio", "720p", "1080p")

PROMPT = (
    "You find the action items in a meeting transcript: things somebody agreed to do. Answer with a JSON object "
    '{"items": [{"task": "...", "owner": "...", "due": "...", "quote": "..."}]}. task: what is to be done, in the '
    "language of the meeting. owner: the name of the speaker who will do it, exactly as in the transcript, or null. "
    "due: the deadline as it was said, or null. quote: the words of the line it comes from, with its time [mm:ss]. "
    "Only items the transcript states; no suggestions of your own. An empty list when there are none."
)


@dataclass(frozen=True)
class Config:
    api_secret: str
    ai: AIConfig
    every: float = 120.0  # seconds between two lists while the meeting goes on
    out_dir: str = "action-items"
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
            level = int(env.get("ACTION_ITEMS_VAD_LEVEL") or 500)
            every = float(env.get("ACTION_ITEMS_EVERY") or 120)
        except ValueError:
            raise ValueError("ACTION_ITEMS_VAD_LEVEL and ACTION_ITEMS_EVERY are numbers") from None
        if not 1 <= level <= 32767:
            raise ValueError("ACTION_ITEMS_VAD_LEVEL must be between 1 and 32767")
        if every < 10:
            raise ValueError("ACTION_ITEMS_EVERY is 10 seconds or more")
        resolution = env.get("MAX_RESOLUTION") or "720p"
        if resolution not in RESOLUTIONS:
            raise ValueError("MAX_RESOLUTION must be audio, 720p or 1080p")
        return cls(api_secret=secret, ai=AIConfig.from_env(env), every=every,
                   out_dir=env.get("ACTION_ITEMS_DIR") or "action-items", level=level, max_resolution=resolution)


def mint_token(tokens: AccessToken, room: str, max_resolution: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Action items",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution=max_resolution,  # the same value as the people's tokens
        # Written out: a token without grants allows everything. It listens
        # and sends messages; it publishes nothing.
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
    at: float  # seconds since it joined
    speaker: str
    text: str


def mmss(seconds: float) -> str:
    s = max(0, int(seconds))
    return "%02d:%02d" % (s // 60, s % 60) if s < 3600 else "%d:%02d:%02d" % (s // 3600, s // 60 % 60, s % 60)


def transcript_text(lines: List[Line]) -> str:
    """The lines of every speaker in the order they were said: "[mm:ss] Name: text"."""
    return "".join("[%s] %s: %s\n" % (mmss(l.at), l.speaker, l.text) for l in sorted(lines, key=lambda l: l.at))


def parse_items(answer: str, speakers: Set[str]) -> List[Dict[str, Optional[str]]]:
    """The items of the model's answer, checked: a task is required, an owner
    who did not speak becomes null, and anything else is dropped."""
    text = answer.strip()
    if text.startswith("```"):  # a model that wraps JSON in a code block anyway
        text = re.sub(r"^```[a-z]*\s*|\s*```$", "", text)
    try:
        data = json.loads(text)
    except ValueError:
        raise ValueError("the model did not answer with JSON: %s" % answer[:120]) from None
    raw = data.get("items") if isinstance(data, dict) else None
    items: List[Dict[str, Optional[str]]] = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("task"), str) or not item["task"].strip():
            continue

        def text_or_none(key: str) -> Optional[str]:
            value = item.get(key)
            return value.strip()[:300] if isinstance(value, str) and value.strip() else None

        owner = text_or_none("owner")
        items.append({"task": item["task"].strip()[:300], "owner": owner if owner in speakers else None,
                      "due": text_or_none("due"), "quote": text_or_none("quote")})
    return items


def fit_message(items: List[Dict[str, Optional[str]]], final: bool, limit: int = MAX_MESSAGE) -> str:
    """As many items as fit in one message; ``more`` counts the rest."""
    for n in range(len(items), -1, -1):
        payload = json.dumps({"final": final, "items": items[:n], "more": len(items) - n}, ensure_ascii=False)
        if len(payload.encode()) <= limit:
            return payload
    return json.dumps({"final": final, "items": [], "more": len(items)})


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


@dataclass
class Meeting:
    room: str
    folder: Path
    started: float = field(default_factory=time.monotonic)
    lines: List[Line] = field(default_factory=list)
    speakers: Set[str] = field(default_factory=set)
    pending: Set["asyncio.Task[None]"] = field(default_factory=set)
    items: List[Dict[str, Optional[str]]] = field(default_factory=list)

    def save(self, status: str, **extra: Any) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        info = {"room": self.room, "status": status, "speakers": sorted(self.speakers), "lines": len(self.lines),
                "items": len(self.items), **extra}
        (self.folder / "meeting.json").write_text(json.dumps(info, indent=2), encoding="utf-8")


class ActionItems:
    def __init__(self, room: rtc.Room, meeting: Meeting, ai: AI, config: Config) -> None:
        self.room, self.meeting, self.ai, self.config = room, meeting, ai, config
        self._count = 0
        self._seen = 0  # lines in the last list

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        """Reads one microphone until it ends; each utterance is transcribed
        in a task of its own."""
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
        except Exception as e:  # the meeting goes on
            log.error("no text for %s at %s: %s", who, mmss(at), e)
            return
        if not text:
            return
        self.meeting.lines.append(Line(at, who, text))
        self._count += 1
        segment = "items-%d" % self._count
        await send_again(lambda: rtc.send_transcript(self.room, text[:1000], segment=segment, final=True, speaker=identity,
                                                     language=self.ai.config.language), "caption")

    # purpleume:excerpt start
    async def refresh(self, final: bool = False) -> None:
        """Asks the model for the action items in the transcript so far and
        sends the list to everyone in the room on the topic action-items."""
        if not final and len(self.meeting.lines) == self._seen:
            return  # nothing new was said since the last list
        self._seen = len(self.meeting.lines)
        transcript = transcript_text(self.meeting.lines)[-MAX_PROMPT:]
        if not transcript:
            return
        answer = await self.ai.chat(PROMPT, "Speakers: %s\n\nTranscript:\n\n%s" % (
            ", ".join(sorted(self.meeting.speakers)), transcript), json_object=self.ai.config.json_object)
        self.meeting.items = parse_items(answer, self.meeting.speakers)
        log.info("%d action items in %s", len(self.meeting.items), self.meeting.room)
        if self.room.state == "connected" and self.room.participants:
            payload = fit_message(self.meeting.items, final)
            await send_again(lambda: self.room.send_message(payload, topic=TOPIC), "action items")

    # purpleume:excerpt end

    async def every(self) -> None:
        """A list every ACTION_ITEMS_EVERY seconds while the meeting goes on."""
        while True:
            await asyncio.sleep(self.config.every)
            try:
                await asyncio.wait_for(self.refresh(), 300)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # the next round tries again
                log.error("no action items this time: %s", e)

    async def finish(self) -> Path:
        """The last list from the whole meeting, and the files."""
        await asyncio.gather(*list(self.meeting.pending), return_exceptions=True)  # the last utterances
        folder = self.meeting.folder
        self.meeting.save("writing")
        (folder / "transcript.txt").write_text(transcript_text(self.meeting.lines), encoding="utf-8")
        if not self.meeting.lines:
            self.meeting.save("empty")
            return folder
        try:
            await asyncio.wait_for(self.refresh(final=True), 300)
        except Exception as e:
            self.meeting.save("failed", error=str(e)[:300] or type(e).__name__)
            raise
        (folder / "action-items.json").write_text(json.dumps({"room": self.meeting.room, "items": self.meeting.items},
                                                             indent=2, ensure_ascii=False), encoding="utf-8")
        self.meeting.save("done")
        return folder


def meeting_folder(out_dir: str, room: str) -> Path:
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
    return Path(out_dir) / ("%s-%s" % (re.sub(r"[^A-Za-z0-9_.-]", "_", room), stamp))


async def run(room_name: str, config: Config, ai: Optional[AI] = None, stop: Optional[asyncio.Event] = None) -> Path:
    """Joins the room, listens until ``stop`` is set, it has been alone for
    LEAVE_AFTER seconds or the room has ended, and returns the folder."""
    tokens = AccessToken(config.api_secret)
    ai = ai or AI(config.ai)
    stop = stop or asyncio.Event()
    meeting = Meeting(room_name, meeting_folder(config.out_dir, room_name))
    listeners: Set["asyncio.Task[None]"] = set()
    worker: Optional[ActionItems] = None
    early: List[rtc.RemoteAudioTrack] = []

    async def mint() -> str:
        return mint_token(tokens, room_name, config.max_resolution)

    def start(track: rtc.RemoteAudioTrack) -> None:
        assert worker is not None
        log.info("listening to %s", track.participant.identity)
        task = asyncio.create_task(worker.listen(track))
        listeners.add(task)
        task.add_done_callback(listeners.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                start(event.track) if worker is not None else early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    log.info("listening for action items in %s", room_name)
    meeting.started = time.monotonic()
    meeting.save("listening")
    try:
        async with room:
            worker = ActionItems(room, meeting, ai, config)
            for track in early:
                start(track)
            rounds = asyncio.create_task(worker.every())
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER and not stop.is_set():
                try:
                    await asyncio.wait_for(stop.wait(), 1)
                except asyncio.TimeoutError:
                    pass
                alone = alone + 1 if not room.participants else 0.0
            for task in [rounds, *listeners]:
                task.cancel()
            await asyncio.gather(rounds, *listeners, return_exceptions=True)
            return await worker.finish()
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
        sys.exit("usage: python action_items.py <room>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    print(asyncio.run(run(sys.argv[1], config)))


if __name__ == "__main__":
    main()
