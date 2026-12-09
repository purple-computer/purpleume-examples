"""A note-taker in a purpleUMe room: it writes down who said what, and when the
meeting is over it posts a summary to a Slack channel.

    python notetaker.py <room>

It hears every microphone in the room, cuts each into utterances, turns them
into text and shows them in the room as captions. When everybody else has
left, it leaves too, which ends the room, asks a model for a summary of the
transcript and posts it to SLACK_WEBHOOK_URL. It publishes nothing.
server.py starts one for every meeting of its page.
"""

from __future__ import annotations

import array
import asyncio
import datetime as dt
import io
import logging
import math
import os
import sys
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional, Set

import httpx
from purpleume import AccessToken, Grants, ValidationError, rtc

log = logging.getLogger("notetaker")

RATE = 16000  # Hz: what the note-taker hears, 16-bit mono PCM (enough for speech to text)
CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "notetaker"
FIRST_WAIT = 120.0  # seconds for the first person to arrive
LEAVE_AFTER = 15.0  # seconds without anybody else in the room before the meeting counts as over
TRANSCRIPT_LIMIT = 60000  # characters of transcript that go to the model; the end of a longer meeting is kept

PROMPT = (
    "You write the notes of a meeting for a team's Slack channel. You read the transcript, one line per utterance, "
    "with the speaker's name. Write a short summary in plain text: two or three sentences on what the meeting was "
    "about, then 'Decisions:' and 'Action items:' as lists with '- ' (with the owner's name when it was said). "
    "Write 'none' under a heading when there is nothing for it. Use only what is in the transcript."
)


@dataclass(frozen=True)
class Config:
    api_secret: str
    base_url: str
    stt_model: str
    chat_model: str
    slack_url: str
    api_key: Optional[str] = None
    language: Optional[str] = None
    prompt: str = PROMPT
    captions: bool = True
    level: int = 500  # RMS of a 20 ms chunk (16-bit) above which it counts as speech

    def __repr__(self) -> str:  # keeps the secrets, and the webhook URL, out of logs
        return "Config(base_url=%r, stt_model=%r, chat_model=%r)" % (self.base_url, self.stt_model, self.chat_model)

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
        names = ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL", "SLACK_WEBHOOK_URL")
        missing = [n for n in names if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        for name in ("OPENAI_BASE_URL", "SLACK_WEBHOOK_URL"):
            if not env[name].startswith(("https://", "http://")):
                raise ValueError(name + " must start with https:// or http://")
        try:
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        captions = (env.get("NOTETAKER_CAPTIONS") or "on").lower()
        if captions not in ("on", "off"):
            raise ValueError("NOTETAKER_CAPTIONS must be on or off")
        return cls(api_secret=secret, base_url=env["OPENAI_BASE_URL"].rstrip("/"), stt_model=env["OPENAI_STT_MODEL"],
                   chat_model=env["OPENAI_CHAT_MODEL"], slack_url=env["SLACK_WEBHOOK_URL"],
                   api_key=env.get("OPENAI_API_KEY") or None, language=env.get("AGENT_LANGUAGE") or None,
                   prompt=env.get("SUMMARY_PROMPT") or PROMPT, captions=captions == "on", level=level)


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts 16-bit mono PCM into utterances by loudness. Feed it chunks of
    about 20 ms; it returns the sound of an utterance when the speaker has
    stopped, b"" for one too short to keep, and None otherwise."""

    START = 3  # loud chunks in a row that begin an utterance
    END = 0.7  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 15.0  # seconds; a longer utterance is cut here

    def __init__(self, rate: int, level: int) -> None:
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
        if spoken < self.SHORTEST:
            return b""
        keep = len(sound) - int(max(0.0, self._quiet - 0.2) * self.rate) * 2
        return sound[: keep - keep % 2]


def to_wav(pcm: bytes, rate: int) -> bytes:
    """16-bit mono PCM as a WAV file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


@dataclass(frozen=True)
class Line:
    at: dt.datetime
    name: str
    text: str


def transcript_text(lines: List[Line]) -> str:
    text = "\n".join("[%s] %s: %s" % (line.at.strftime("%H:%M"), line.name, line.text) for line in lines)
    return text[-TRANSCRIPT_LIMIT:]


def slack_escape(text: str) -> str:
    """Slack reads <...> as links and mentions; these three must be escaped."""
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def slack_message(room: str, started: dt.datetime, ended: dt.datetime, people: List[str], summary: str) -> Dict[str, str]:
    minutes = max(1, round((ended - started).total_seconds() / 60))
    head = "*Meeting %s*, %s UTC, %d min, with %s" % (
        room, started.strftime("%Y-%m-%d %H:%M"), minutes, ", ".join(people) or "nobody who spoke")
    return {"text": slack_escape(head + "\n\n" + summary)}


class Services:
    """/audio/transcriptions and /chat/completions of one OpenAI-style server,
    and the Slack incoming webhook."""

    def __init__(self, config: Config, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._models = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                         timeout=httpx.Timeout(10, read=120), transport=transport)
        self._slack = httpx.AsyncClient(timeout=15, transport=transport)

    async def transcribe(self, pcm: bytes) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._models.post("audio/transcriptions", data=data,
                                      files={"file": ("speech.wav", to_wav(pcm, RATE), "audio/wav")})
        res.raise_for_status()
        return str(res.json().get("text", "")).strip()

    async def summarize(self, lines: List[Line]) -> str:
        messages = [{"role": "system", "content": self.config.prompt},
                    {"role": "user", "content": "Transcript:\n" + transcript_text(lines)}]
        res = await self._models.post("chat/completions", json={"model": self.config.chat_model, "messages": messages})
        res.raise_for_status()
        return str(res.json()["choices"][0]["message"]["content"] or "").strip()

    async def post_to_slack(self, message: Dict[str, str]) -> None:
        """Tries three times when Slack is busy (429) or failing (5xx)."""
        for tries in range(3):
            res = await self._slack.post(self.config.slack_url, json=message)
            if res.status_code < 400:
                return
            if res.status_code != 429 and res.status_code < 500 or tries == 2:
                raise RuntimeError("Slack answered %d: %s" % (res.status_code, res.text[:200]))
            await asyncio.sleep(float(res.headers.get("retry-after") or 2 ** tries))

    async def close(self) -> None:
        await self._models.aclose()
        await self._slack.aclose()


class Notetaker:
    """Collects the lines of one meeting and posts the summary at the end."""

    def __init__(self, room: rtc.Room, room_name: str, services: Services, config: Config) -> None:
        self.room, self.room_name, self.services, self.config = room, room_name, services, config
        self.lines: List[Line] = []
        self.started = dt.datetime.now(dt.timezone.utc)
        self._working: Set["asyncio.Task[None]"] = set()
        self._segments = 0

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        identity = track.participant.identity
        stream = track.stream(RATE)
        utterances = Utterances(RATE, self.config.level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not utterances.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from somebody who is muted
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                if heard:
                    name = track.participant.name or identity
                    task = asyncio.create_task(self._heard(heard, identity, name))
                    self._working.add(task)
                    task.add_done_callback(self._working.discard)
        finally:
            stream.close()

    async def _heard(self, pcm: bytes, identity: str, name: str) -> None:
        at = dt.datetime.now(dt.timezone.utc)
        try:
            text = await self.services.transcribe(pcm)
        except Exception as e:  # the meeting goes on without this line
            log.error("no transcript: %s", e)
            return
        if not text:
            return
        self.lines.append(Line(at, name, text))
        log.info("heard %s (%d characters)", identity, len(text))
        if self.config.captions and self.room.state == "connected":
            self._segments += 1
            try:
                await rtc.send_transcript(self.room, text[:1000], segment=str(self._segments), final=True, speaker=identity)
            except rtc.RTCError as e:  # the caption is lost, the line is kept
                log.warning("caption not sent: %s", e.code)

    # purpleume:excerpt start
    async def finish(self) -> bool:
        """After the meeting: the summary of everything that was said goes to
        Slack. Returns whether a message was posted."""
        if self._working:  # utterances still being transcribed
            await asyncio.wait(list(self._working), timeout=60)
        lines = sorted(self.lines, key=lambda line: line.at)
        if not lines:
            log.info("nothing was said in %s; no summary", self.room_name)
            return False
        try:
            summary = await self.services.summarize(lines)
        except Exception as e:
            log.error("no summary for %s: %s", self.room_name, e)
            summary = "The summary could not be written (%s). The meeting had %d lines." % (type(e).__name__, len(lines))
        people = list(dict.fromkeys(line.name for line in lines))
        message = slack_message(self.room_name, self.started, dt.datetime.now(dt.timezone.utc), people, summary)
        try:
            await self.services.post_to_slack(message)
        except Exception as e:
            log.error("the summary of %s did not reach Slack: %s", self.room_name, e)
            return False
        log.info("posted the summary of %s to Slack (%d lines)", self.room_name, len(lines))
        return True
    # purpleume:excerpt end


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Note-taker",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # the same as the people in the meeting
        # Written out: a token without grants allows everything. The note-taker
        # listens and sends captions; it publishes nothing.
        grants=Grants(publish=False, subscribe=True, message=True),
    )


async def run(room_name: str, config: Config) -> bool:
    """Joins the room, stays while somebody else is there, then posts the
    summary. Returns whether it reached Slack."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    notes: Optional[Notetaker] = None
    early: List[rtc.RemoteAudioTrack] = []
    listening: List["asyncio.Task[None]"] = []

    def offer(track: rtc.RemoteAudioTrack) -> None:
        assert notes is not None
        log.info("listening to %s", track.participant.identity)
        listening.append(asyncio.create_task(notes.listen(track)))

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                (offer if notes is not None else early.append)(event.track)
        elif isinstance(event, rtc.Disconnected):
            why = event.error.reason if event.error is not None and event.error.reason else None
            log.info("left %s: %s%s", room_name, event.reason, f" ({why})" if why else "")

    room = await asyncio.wait_for(
        rtc.connect(await mint(), subscribe="audio", messages=config.captions, on_event=on_event, get_token=mint), 30)
    log.info("joined %s", room_name)
    services = Services(config)
    try:
        async with room:
            notes = Notetaker(room, room_name, services, config)
            for track in early:
                offer(track)
            waited, alone, met = 0.0, 0.0, False
            while room.state != "disconnected":
                await asyncio.sleep(1)
                waited += 1
                met = met or bool(room.participants)
                alone = alone + 1 if not room.participants else 0.0
                if (met and alone >= LEAVE_AFTER) or (not met and waited >= FIRST_WAIT):
                    break
            for task in listening:
                task.cancel()
            await asyncio.gather(*listening, return_exceptions=True)
        # Out of the room: with nobody left, purpleUMe ends it.
        return await notes.finish()
    finally:
        await services.close()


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
    logging.getLogger("httpx").setLevel(logging.WARNING)  # its log would show the webhook URL
    load_env_file()
    if len(sys.argv) != 2:
        sys.exit("python notetaker.py <room>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1], config))


if __name__ == "__main__":
    main()
