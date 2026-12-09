"""A participant that captions a purpleUMe room and translates each line into
the languages its viewers have chosen.

    python captioner.py <room>

It joins without publishing, transcribes each speaker's microphone line by
line (the model detects the language of each line), sends the line as it was
said to everybody with send_transcript, and a translation to the viewers of
each other language, addressed to them with `to`. Viewers choose their
language with a message on the topic caption.language. server.py starts one
for every room of its page.
"""

from __future__ import annotations

import array
import asyncio
import json
import logging
import math
import os
import sys
from dataclasses import dataclass
from typing import Awaitable, Dict, List, Optional, Set, Tuple, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLM, LLMConfig

log = logging.getLogger("captioner")

RATE = 16000  # Hz: what the captioner hears, 16-bit mono PCM; speech models want no more
IDENTITY = "captioner"
LANGUAGE_TOPIC = "caption.language"  # viewer -> captioner: {"language": "ja"}; captioner -> all: {"ask": "language"}
TRANSLATION_TOPIC = "caption.translation"  # captioner -> viewers of a language
LEAVE_AFTER = 30.0  # seconds without anybody else in the room before the captioner leaves
MAX_TO = 16  # identities in the `to` of one message


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
    languages: Tuple[str, ...] = ("en", "ja", "es", "fr", "de", "zh", "ko", "pt")  # what viewers may choose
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
        languages = tuple(x.strip().lower() for x in (env.get("CAPTION_LANGUAGES") or ",".join(cls.languages)).split(",") if x.strip())
        if not languages or any(not x.isalpha() or len(x) > 3 for x in languages):
            raise ValueError("CAPTION_LANGUAGES is a list of language codes such as en,ja,es")
        try:
            level = int(env.get("CAPTION_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("CAPTION_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("CAPTION_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), languages=languages, level=level)


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Lines:
    """Cuts 16-bit mono PCM into lines at pauses. Feed it chunks of about
    20 ms; it returns the sound of a line when the speaker pauses, else None."""

    START = 3  # loud chunks in a row that begin a line
    END = 0.6  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 12.0  # seconds; a longer line is cut here, so captions stay short

    def __init__(self, rate: int, level: int) -> None:
        self.rate, self.level = rate, level
        self._sound = bytearray()
        self._talking = False
        self._loud = 0
        self._quiet = 0.0
        self._spoken = 0.0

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


class Captioner:
    def __init__(self, room: rtc.Room, config: Config, llm: Optional[LLM] = None) -> None:
        self.room, self.config = room, config
        self.llm = llm or LLM(config.llm)
        self.viewers: Dict[str, str] = {}  # identity -> the language that viewer reads
        self._tasks: Set["asyncio.Task[None]"] = set()
        self._lines = 0

    # Who reads what: viewers tell the captioner, and leave the table when they leave.

    def on_message(self, message: rtc.Message) -> None:
        if message.topic != LANGUAGE_TOPIC or message.sender is None:
            return
        try:
            language = json.loads(message.payload).get("language")
        except (ValueError, AttributeError):
            return
        if language in self.config.languages:  # only languages you offer: each one costs translations
            self.viewers[message.sender.identity] = language
            log.info("%s reads %s", message.sender.identity, language)

    def left(self, identity: str) -> None:
        self.viewers.pop(identity, None)

    def readers(self) -> Dict[str, List[str]]:
        """language -> the identities that read it, right now."""
        table: Dict[str, List[str]] = {}
        for identity, language in self.viewers.items():
            table.setdefault(language, []).append(identity)
        return table

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        speaker = track.participant.identity
        lines = Lines(RATE, self.config.level)
        async for chunk in track.stream(RATE):
            line = lines.feed(chunk.data)
            if line:
                self._spawn(self._caption(line, speaker))

    # purpleume:excerpt start
    async def _caption(self, sound: bytes, speaker: str) -> None:
        text, spoken = await self.llm.transcribe(sound, RATE)
        if not text:
            return
        self._lines += 1
        segment = "%s-%d" % (speaker, self._lines)
        # The line as it was said, for everybody.
        await self._send(rtc.send_transcript(self.room, text[:1000], segment=segment, final=True,
                                             speaker=speaker, language=spoken))
        # One translation per language somebody reads, each sent only to its readers.
        targets = {lang: who for lang, who in self.readers().items() if lang != spoken}
        await asyncio.gather(*(self._translate(text, segment, speaker, lang, who) for lang, who in targets.items()))

    async def _translate(self, text: str, segment: str, speaker: str, language: str, readers: List[str]) -> None:
        try:
            translated = await self.llm.translate(text, language)
        except Exception as e:  # the original line is on the page already
            log.error("no %s translation: %s", language, e)
            return
        payload = json.dumps({"segment": segment, "text": translated[:1000], "language": language,
                              "speaker": speaker}, ensure_ascii=False)
        for i in range(0, len(readers), MAX_TO):  # at most 16 identities per message
            await self._send(self.room.send_message(payload, topic=TRANSLATION_TOPIC, to=readers[i : i + MAX_TO]))

    # purpleume:excerpt end

    def _spawn(self, work: Awaitable[None]) -> None:
        async def run() -> None:
            try:
                await work
            except Exception as e:  # captions go on with the next line
                log.error("no caption: %s", e)

        task = asyncio.create_task(run())
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)

    async def close(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        await self.llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Captions",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="720p",  # the room class of the people in the call
        # Written out: a token without grants allows everything. The
        # captioner publishes nothing; it listens and sends messages.
        grants=Grants(publish=False, subscribe=True, message=True),
    )


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when nobody else has been in it for
    LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    captioner: Optional[Captioner] = None
    early: List[Union[rtc.RemoteAudioTrack, rtc.Message]] = []
    listening: Set["asyncio.Task[None]"] = set()

    def start(track: rtc.RemoteAudioTrack) -> None:
        assert captioner is not None
        task = asyncio.create_task(captioner.listen(track))
        listening.add(task)
        task.add_done_callback(listening.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                start(event.track) if captioner is not None else early.append(event.track)
        elif isinstance(event, rtc.ParticipantLeft) and captioner is not None:
            captioner.left(event.participant.identity)
        elif isinstance(event, rtc.MessagesStateChanged) and event.state == "open":
            task = asyncio.create_task(ask(room))
            listening.add(task)
            task.add_done_callback(listening.discard)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    async def ask(room: rtc.Room) -> None:
        """Messages sent while the captioner's message connection was not open
        are missed, so it asks the viewers for their language whenever it
        opens. Right after it opens, sending can still fail: try again."""
        for _ in range(5):
            try:
                await room.send_message(json.dumps({"ask": "language"}), topic=LANGUAGE_TOPIC)
                return
            except rtc.RTCError as e:
                if e.code != "not_connected":
                    log.info("could not ask for languages: %s", e.code)
                    return
                await asyncio.sleep(1)

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        (captioner.on_message if captioner is not None else early.append)(message)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event,
                             on_message=on_message, get_token=mint)
    log.info("joined %s, translating into %s", room_name, ",".join(config.languages))
    async with room:
        captioner = Captioner(room, config)
        for item in early:
            start(item) if isinstance(item, rtc.RemoteAudioTrack) else captioner.on_message(item)
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            for task in list(listening):
                task.cancel()
            await asyncio.gather(*listening, return_exceptions=True)
            await captioner.close()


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
        sys.exit("python captioner.py <room>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1], config))


if __name__ == "__main__":
    main()
