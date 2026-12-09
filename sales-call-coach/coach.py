"""A sales coach in a purpleUMe room: it listens to both sides of a call and
sends hints that only the salesperson receives.

    python coach.py <room> <seller identity>

It hears every microphone in the room, cuts each into utterances, turns them
into text, and after each thing the customer says asks a model whether the
salesperson should hear a hint. Hints and the running transcript go to the
salesperson alone, with room.send_message(..., to=[seller]). The coach
publishes nothing. server.py starts one for every call of its page.
"""

from __future__ import annotations

import array
import asyncio
import io
import json
import logging
import math
import os
import sys
import wave
from dataclasses import dataclass
from typing import Awaitable, Callable, Dict, List, Optional

import httpx
from purpleume import AccessToken, Grants, ValidationError, rtc

log = logging.getLogger("coach")

RATE = 16000  # Hz: what the coach hears, 16-bit mono PCM (enough for speech to text)
CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "coach"
LEAVE_AFTER = 30.0  # seconds without anybody in the room before the coach leaves
TRANSCRIPT_LINES = 30  # lines of the call that go to the model with each request

PROMPT = (
    "You coach a salesperson during a live sales call. You read the transcript so far. After the customer's last "
    "words, decide whether one short hint would help the salesperson right now: a question to ask, how to answer an "
    "objection, or the next step to propose. Answer with JSON only: {\"hint\": \"...\", \"kind\": \"question\" | "
    "\"objection\" | \"next_step\"}. The hint is at most 20 words, addressed to the salesperson. When no hint would "
    "help, answer {\"hint\": \"\"}."
)


@dataclass(frozen=True)
class Config:
    api_secret: str
    base_url: str
    stt_model: str
    chat_model: str
    api_key: Optional[str] = None
    language: Optional[str] = None
    prompt: str = PROMPT
    level: int = 500  # RMS of a 20 ms chunk (16-bit) above which it counts as speech

    def __repr__(self) -> str:  # keeps the secrets out of logs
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
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        if not env["OPENAI_BASE_URL"].startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        try:
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, base_url=env["OPENAI_BASE_URL"].rstrip("/"), stt_model=env["OPENAI_STT_MODEL"],
                   chat_model=env["OPENAI_CHAT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None,
                   language=env.get("AGENT_LANGUAGE") or None, prompt=env.get("COACH_PROMPT") or PROMPT, level=level)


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


def parse_hint(content: str) -> Optional[Dict[str, str]]:
    """The model's JSON, also inside a code fence; None when there is no hint."""
    text = content.strip()
    start, end = text.find("{"), text.rfind("}")
    try:
        body = json.loads(text[start : end + 1]) if start >= 0 < end else None
    except ValueError:
        body = None
    if not isinstance(body, dict):
        return None
    hint = str(body.get("hint") or "").strip()
    kind = str(body.get("kind") or "")
    if not hint:
        return None
    return {"hint": hint[:300], "kind": kind if kind in ("question", "objection", "next_step") else "question"}


class Models:
    """/audio/transcriptions and /chat/completions of one OpenAI-style server."""

    def __init__(self, config: Config, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=60), transport=transport)

    async def transcribe(self, pcm: bytes) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post("audio/transcriptions", data=data,
                                    files={"file": ("speech.wav", to_wav(pcm, RATE), "audio/wav")})
        res.raise_for_status()
        return str(res.json().get("text", "")).strip()

    async def hint(self, lines: List[str]) -> Optional[Dict[str, str]]:
        messages = [{"role": "system", "content": self.config.prompt},
                    {"role": "user", "content": "Transcript so far:\n" + "\n".join(lines[-TRANSCRIPT_LINES:])}]
        res = await self._http.post("chat/completions", json={"model": self.config.chat_model, "messages": messages})
        res.raise_for_status()
        return parse_hint(str(res.json()["choices"][0]["message"]["content"] or ""))

    async def close(self) -> None:
        await self._http.aclose()


def role_of(identity: str) -> str:
    return "Salesperson" if identity.startswith("seller-") else "Customer"


class Coach:
    """Listens to every microphone; hints and transcript go to ``seller`` only."""

    def __init__(self, room: rtc.Room, seller: str, models: Models, level: int) -> None:
        self.room, self.seller, self.models, self.level = room, seller, models, level
        self.lines: List[str] = []
        self._segments = 0
        self._hinting: Optional[asyncio.Task[None]] = None
        self._again = False

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        identity = track.participant.identity
        stream = track.stream(RATE)
        utterances = Utterances(RATE, self.level)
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
                    asyncio.create_task(self._heard(heard, identity))
        finally:
            stream.close()

    async def _heard(self, pcm: bytes, identity: str) -> None:
        try:
            text = await self.models.transcribe(pcm)
        except Exception as e:  # the call goes on
            log.error("no transcript: %s", e)
            return
        if not text:
            return
        self.lines.append("%s: %s" % (role_of(identity), text))
        self._segments += 1
        segment = str(self._segments)
        await self._send(lambda: rtc.send_transcript(self.room, text[:1000], segment=segment, final=True,
                                                     speaker=identity, to=[self.seller]))
        if role_of(identity) == "Customer":
            self.request_hint()

    def request_hint(self) -> None:
        """One request at a time; words that arrive meanwhile ask once more after it."""
        if self._hinting is not None and not self._hinting.done():
            self._again = True
            return
        self._hinting = asyncio.create_task(self._hint())

    # purpleume:excerpt start
    async def _hint(self) -> None:
        while True:
            self._again = False
            try:
                hint = await self.models.hint(self.lines)
            except Exception as e:  # the call goes on without this hint
                log.error("no hint: %s", e)
                hint = None
            if hint is not None:
                log.info("hint (%s) for %s", hint["kind"], self.seller)
                # Addressed to the salesperson's identity: the customer's app never receives it.
                await self._send(lambda: self.room.send_message(json.dumps(hint), topic="coach.hint", to=[self.seller]))
            if not self._again:
                return

    async def _send(self, send: Callable[[], Awaitable[object]]) -> None:
        """Sends, and tries twice more while the message connection is still opening."""
        for tries in range(3):
            try:
                await send()
                return
            except rtc.RTCError as e:
                if e.code != "not_connected" or tries == 2:
                    log.warning("message not sent: %s", e.code)
                    return
            await asyncio.sleep(0.5)
    # purpleume:excerpt end


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Coach",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="720p",  # the same as the people in the call
        # Written out: a token without grants allows everything. The coach
        # listens and sends messages; it publishes nothing.
        grants=Grants(publish=False, subscribe=True, message=True),
    )


async def run(room_name: str, seller: str, config: Config) -> None:
    """Joins the room and returns when it has been empty for LEAVE_AFTER
    seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    coach: Optional[Coach] = None
    early: List[rtc.RemoteAudioTrack] = []
    listening: List["asyncio.Task[None]"] = []

    def offer(track: rtc.RemoteAudioTrack) -> None:
        assert coach is not None
        log.info("listening to %s", track.participant.identity)
        listening.append(asyncio.create_task(coach.listen(track)))

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                (offer if coach is not None else early.append)(event.track)
        elif isinstance(event, rtc.Disconnected):
            why = event.error.reason if event.error is not None and event.error.reason else None
            log.info("left %s: %s%s", room_name, event.reason, f" ({why})" if why else "")

    room = await asyncio.wait_for(
        rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint), 30)
    log.info("joined %s, hints for %s", room_name, seller)
    models = Models(config)
    async with room:
        coach = Coach(room, seller, models, config.level)
        for track in early:
            offer(track)
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            for task in listening:
                task.cancel()
            await asyncio.gather(*listening, return_exceptions=True)
            await models.close()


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
    if len(sys.argv) != 3:
        sys.exit("python coach.py <room> <seller identity>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1], sys.argv[2], config))


if __name__ == "__main__":
    main()
