"""The survey agent: a participant that asks each question, takes the reply
(spoken, or typed on the page), turns it into a typed value and saves it.

    python agent.py <room> <respondent identity>

server.py starts one for each respondent. SURVEY_MODE=typed (the default)
shows the questions as captions and reads typed replies; SURVEY_MODE=voice
also speaks them and transcribes spoken replies (speech.py).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import sys
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

from purpleume import AccessToken, Grants, ValidationError, rtc

import speech
from survey import Extractor, Question, Store, Survey, Unclear, parse_answer

log = logging.getLogger("agent")

IDENTITY = "survey-agent"
RATE = 24000  # Hz: what the agent hears and speaks, 16-bit mono PCM
QUESTION_TOPIC = "survey.question"  # agent -> page: {"index", "total", "id", "type", "choices"}
ANSWER_TOPIC = "survey.answer"  # agent -> page: {"id", "value", "shown", "skipped"}
DONE_TOPIC = "survey.done"  # agent -> page: {"status"}
REPLY_TOPIC = "survey.reply"  # page -> agent: a typed reply
REDO_TOPIC = "survey.redo"  # page -> agent: "Change", right after an answer
OK_TOPIC = "survey.ok"  # page -> agent: "Correct", saves at once
READY_TOPIC = "survey.ready"  # page -> agent: its messages are open; sent until the first question
WAIT_FOR_RESPONDENT = 60.0  # seconds


@dataclass(frozen=True)
class Config:
    api_secret: str
    survey_file: str = "survey.json"
    db_file: str = "answers.sqlite3"
    speech: Optional[speech.SpeechConfig] = None  # None: SURVEY_MODE=typed
    level: int = 500  # RMS of a 20 ms chunk above which it counts as speech
    reply_timeout: float = 25.0  # seconds to wait for a reply before asking again
    confirm_seconds: float = 4.0  # seconds the page shows the answer with Change

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "Config":
        secret = env.get("PURPLEUME_API_SECRET", "")
        if not secret:
            raise ValueError("Set PURPLEUME_API_SECRET in .env (see .env.example).")
        try:
            AccessToken(secret)
        except ValidationError:
            raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        mode = env.get("SURVEY_MODE") or "typed"
        if mode not in ("typed", "voice"):
            raise ValueError("SURVEY_MODE must be typed or voice, not %r" % mode)
        try:
            level = int(env.get("SURVEY_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("SURVEY_VAD_LEVEL must be a whole number") from None
        return cls(
            api_secret=secret,
            survey_file=env.get("SURVEY_FILE") or "survey.json",
            db_file=env.get("SURVEY_DB") or "answers.sqlite3",
            speech=speech.SpeechConfig.from_env(env) if mode == "voice" else None,
            level=level,
        )


class Interview:
    """One respondent, one pass through the survey. The room is anything with
    send_message; the voice, anything with push, drain and clear."""

    def __init__(self, room: Any, survey: Survey, store: Store, response_id: str, config: Config,
                 voice: Any = None, talk: Optional[speech.Speech] = None, extractor: Optional[Extractor] = None) -> None:
        self.room, self.survey, self.store, self.response_id, self.config = room, survey, store, response_id, config
        self.voice, self.talk, self.extractor = voice, talk, extractor
        self.inbox: "asyncio.Queue[Tuple[str, str]]" = asyncio.Queue()  # (topic, payload) from the respondent
        self.spoken: "asyncio.Queue[bytes]" = asyncio.Queue()  # utterances, when speaking is on
        self.speaking = False
        self._segment = 0

    async def send(self, topic: str, body: Dict[str, Any]) -> None:
        try:
            await self.room.send_message(json.dumps(body, ensure_ascii=False), topic=topic)
        except rtc.RTCError as e:
            log.warning("message not sent: %s", e.code)

    async def say(self, text: str) -> None:
        """A caption on the page, and the same words spoken in voice mode."""
        self._segment += 1
        try:
            await rtc.send_transcript(self.room, text, segment="q%d" % self._segment, final=True)
        except rtc.RTCError as e:
            log.warning("caption not sent: %s", e.code)
        if self.talk is not None and self.voice is not None:
            pcm = await self.talk.speak(text, RATE)
            self.speaking = True
            try:
                await self.voice.push(pcm)  # sent at the speed it is played
                await self.voice.drain()
            finally:
                self.speaking = False

    def drain_replies(self) -> None:
        """Forgets replies that came before the question was asked."""
        for q in (self.inbox, self.spoken):
            while not q.empty():
                q.get_nowait()

    async def reply(self) -> Optional[Tuple[str, str]]:
        """The next reply as (text, "typed" | "spoken"), or None after the timeout."""
        async def typed() -> Tuple[str, str]:
            while True:
                topic, payload = await self.inbox.get()
                if topic == REPLY_TOPIC:
                    return payload[:1000], "typed"

        async def spoken() -> Tuple[str, str]:
            while True:
                pcm = await self.spoken.get()
                assert self.talk is not None
                text = (await self.talk.transcribe(pcm, RATE)).strip()
                if text:
                    return text, "spoken"

        waits = [asyncio.ensure_future(typed())] + ([asyncio.ensure_future(spoken())] if self.talk else [])
        try:
            done, _ = await asyncio.wait(waits, timeout=self.config.reply_timeout, return_when=asyncio.FIRST_COMPLETED)
            return next(iter(done)).result() if done else None
        finally:
            for w in waits:
                w.cancel()

    async def value_of(self, q: Question, text: str) -> Tuple[Any, str]:
        """(value, "rules" | "model"). Raises Unclear."""
        try:
            return parse_answer(q, text), "rules"
        except Unclear:
            if self.extractor is None:
                raise
        return await self.extractor.extract(q, text), "model"

    async def wait_ready(self, timeout: float) -> bool:
        """Whether the page said survey.ready within ``timeout`` seconds."""
        try:
            while True:
                topic, _ = await asyncio.wait_for(self.inbox.get(), timeout)
                if topic == READY_TOPIC:
                    return True
        except asyncio.TimeoutError:
            return False

    async def redo_asked(self) -> bool:
        """Whether the respondent pressed Change while the answer was shown.
        Correct, or a few seconds without either, keeps it."""
        try:
            while True:
                topic, _ = await asyncio.wait_for(self.inbox.get(), self.config.confirm_seconds)
                if topic in (REDO_TOPIC, OK_TOPIC):
                    return topic == REDO_TOPIC
        except asyncio.TimeoutError:
            return False

    # purpleume:excerpt start
    async def ask(self, index: int, q: Question) -> Any:
        """Asks until a value is read: a second time in other words, then it
        skips. Change on the page asks again. Saves what it got."""
        await self.send(QUESTION_TOPIC, {"index": index, "total": len(self.survey.questions), "id": q.id, "type": q.type, "choices": list(q.choices)})
        tries = changes = 0
        while tries < 2:
            self.drain_replies()
            await self.say(q.text if tries == 0 else "Sorry, I did not get that. %s %s" % (q.hint(), q.text))
            got = await self.reply()
            try:
                if got is None:
                    raise Unclear()
                value, how = await self.value_of(q, got[0])
            except Unclear:
                tries += 1
                continue
            await self.send(ANSWER_TOPIC, {"id": q.id, "value": value, "shown": q.show(value), "skipped": False})
            if changes < 2 and await self.redo_asked():
                changes += 1
                continue
            self.store.answer(self.response_id, q.id, value, got[0], how)
            return value
        await self.send(ANSWER_TOPIC, {"id": q.id, "value": None, "shown": "skipped", "skipped": True})
        self.store.answer(self.response_id, q.id, None, got[0] if got else "", "skipped")
        return None
    # purpleume:excerpt end

    async def run(self) -> None:
        if self.survey.intro:
            await self.say(self.survey.intro)
        for i, q in enumerate(self.survey.questions):
            await self.ask(i + 1, q)
        self.store.finish(self.response_id, "complete")
        if self.survey.outro:
            await self.say(self.survey.outro)
        await self.send(DONE_TOPIC, {"status": "complete"})


def mint_token(tokens: AccessToken, room: str, voice: bool) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Survey",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room, the same as the respondent's token
        # Written out: a token without grants allows everything. The agent
        # speaks (voice mode), hears the respondent and sends the questions.
        grants=Grants(publish=voice, subscribe=True, sources=["microphone"] if voice else [], message=True),
    )


async def run(room_name: str, respondent: str, response_id: str, config: Config, survey: Survey, store: Store) -> str:
    """Interviews ``respondent`` in ``room_name``. Returns complete, partial
    (the respondent left first) or absent (they never came)."""
    tokens = AccessToken(config.api_secret)
    voice_mode = config.speech is not None
    talk = speech.Speech(config.speech) if config.speech is not None else None
    extractor = Extractor(config.speech.base_url, config.speech.chat_model, config.speech.api_key) if config.speech and config.speech.chat_model else None
    left = asyncio.Event()
    listening: "set[asyncio.Task[None]]" = set()
    interview: Optional[Interview] = None

    async def mint() -> str:
        return mint_token(tokens, room_name, voice_mode)

    async def listen(track: rtc.RemoteAudioTrack) -> None:
        stream = track.stream(RATE)
        cut = speech.Utterances(RATE, config.level)
        try:
            async for chunk in stream:
                if interview is None or interview.speaking:
                    cut.reset()  # not while the agent talks: it would hear itself through speakers
                    continue
                heard = cut.feed(chunk.data)
                if isinstance(heard, bytes) and heard:
                    interview.spoken.put_nowait(heard)
        finally:
            stream.close()

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.participant.identity == respondent and talk is not None:
                task = asyncio.create_task(listen(event.track))
                listening.add(task)
                task.add_done_callback(listening.discard)
        elif isinstance(event, rtc.ParticipantLeft) and event.participant.identity == respondent:
            left.set()

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        # Only the respondent's replies; the server fills in the sender.
        if interview is not None and message.sender is not None and message.sender.identity == respondent:
            interview.inbox.put_nowait((message.topic, message.payload))

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, on_message=on_message, get_token=mint)
    try:
        voice = rtc.AudioSource(RATE) if voice_mode else None
        if voice is not None:
            await room.publish(voice)
        waited = 0.0
        while room.participant(respondent) is None:
            if waited > WAIT_FOR_RESPONDENT or room.state == "disconnected":
                store.finish(response_id, "absent")
                return "absent"
            await asyncio.sleep(0.5)
            waited += 0.5
        interview = Interview(room, survey, store, response_id, config, voice, talk, extractor)
        # Messages open a few seconds after joining, on both sides. What is sent
        # before that is lost, so begin when the page says it can hear.
        if not await interview.wait_ready(WAIT_FOR_RESPONDENT):
            store.finish(response_id, "absent")
            return "absent"
        asking = asyncio.create_task(interview.run())
        gone = asyncio.create_task(left.wait())
        await asyncio.wait({asking, gone}, return_when=asyncio.FIRST_COMPLETED)
        if not asking.done():
            asking.cancel()
            await asyncio.gather(asking, return_exceptions=True)
            store.finish(response_id, "partial")  # what was answered stays saved
            log.info("%s left before the end", respondent)
            return "partial"
        gone.cancel()
        asking.result()
        await asyncio.sleep(1.0 if voice is None else 0.5)  # let the last caption arrive
        return "complete"
    finally:
        for t in list(listening):
            t.cancel()
        for closing in (talk, extractor):
            if closing is not None:
                await closing.close()
        await room.close()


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
    try:
        config = Config.from_env(dict(os.environ))
        survey = Survey.load(config.survey_file)
    except ValueError as e:
        sys.exit(str(e))
    if len(sys.argv) != 3:
        sys.exit("usage: python agent.py <room> <respondent identity>")
    store = Store(config.db_file)
    response_id = secrets.token_hex(8)
    store.start(response_id, survey.id, sys.argv[1])
    print(asyncio.run(run(sys.argv[1], sys.argv[2], response_id, config, survey, store)))


if __name__ == "__main__":
    main()
