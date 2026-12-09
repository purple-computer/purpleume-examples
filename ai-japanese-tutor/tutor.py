"""A Japanese conversation tutor in a purpleUMe room.

    python tutor.py <room> <learner identity> [beginner|intermediate|advanced]

It listens to one learner, answers in Japanese at the learner's level, and
keeps corrections out of what it says: after each turn a second, separate
prompt writes a correction, which goes to the learner's page as a message on
the topic ``corrections``. The page can ask for the last answer again
(``repeat``) or for slower speech (``slow``) with messages on ``tutor.control``.
server.py starts one tutor per lesson.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Set

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLMConfig, OpenAICompatible, parse_json
from voice import CHUNK, RATE, Utterances, load_env_file, send

log = logging.getLogger("tutor")

IDENTITY = "tutor"
LEAVE_AFTER = 20.0  # seconds alone in the room before the tutor leaves
HISTORY = 20  # messages of the conversation kept for the model
SLOWER = 0.8  # the speed of speech after the learner asked for slower speech


@dataclass(frozen=True)
class Level:
    rules: str  # what the conversation prompt says about the learner's level
    speed: float  # of the tutor's voice, 1.0 normal
    greeting: str


LEVELS: Dict[str, Level] = {
    "beginner": Level(
        "The learner is a beginner (JLPT N5 to N4). Use short sentences in polite form (desu/masu), "
        "everyday words only, and at most one question per answer.",
        0.85,
        "こんにちは。きょうは なにを はなしましょうか。",
    ),
    "intermediate": Level(
        "The learner is intermediate (JLPT N3). Use polite form, natural everyday Japanese, and sentences "
        "of up to about twenty words.",
        1.0,
        "こんにちは。今日はどんな話をしましょうか。",
    ),
    "advanced": Level(
        "The learner is advanced (JLPT N2 or N1). Speak naturally, use casual or polite form as the learner "
        "does, and bring in a few less common words.",
        1.0,
        "こんにちは。最近、何か面白いことはありましたか。",
    ),
}

# The language the reasons of the corrections are written in.
EXPLAIN = {"en": "English", "zh": "Simplified Chinese", "ko": "Korean", "es": "Spanish"}

TALK = (
    "You are a friendly Japanese conversation partner in a voice call. Always answer in Japanese, in one "
    "or two sentences a little above the learner's level, and keep the conversation going. {rules} "
    "Never correct the learner and never explain grammar: corrections are handled elsewhere. What you "
    "write is spoken: no romaji, no lists, no markup, no emoji."
)

CORRECT = (
    "You check one sentence that a learner of Japanese said in a conversation. {rules} Answer with one "
    "JSON object and nothing else: "
    '{{"corrected": "<the sentence as a native speaker would say it, or the same sentence when it is '
    'natural>", "reason": "<one short line in {explain} on what changed, empty when nothing did>", '
    '"words": [{{"word": "<a word from the corrected sentence the learner may not know>", "reading": '
    '"<its reading in hiragana>"}}]}}. At most three words. The sentence was transcribed from speech and '
    "may contain mistakes of the transcription."
)


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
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
        try:
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), level=level)


@dataclass(frozen=True)
class Lesson:
    learner: str  # the identity of the learner; the tutor listens to nobody else
    level: str = "beginner"
    explain: str = "en"


def check_correction(value: Dict[str, Any], heard: str) -> Optional[Dict[str, Any]]:
    """What the model returned, checked and trimmed; None when there is
    nothing to show. The page puts every field in as text, never as HTML."""
    corrected = value.get("corrected")
    if not isinstance(corrected, str) or not corrected.strip():
        return None
    reason = value.get("reason") if isinstance(value.get("reason"), str) else ""
    words: List[Dict[str, str]] = []
    for item in value.get("words") or []:
        if isinstance(item, dict) and isinstance(item.get("word"), str) and isinstance(item.get("reading"), str):
            word, reading = item["word"].strip()[:20], item["reading"].strip()[:40]
            if word and reading:
                words.append({"word": word, "reading": reading})
    corrected = corrected.strip()[:300]
    if corrected == heard.strip() and not words:
        return None  # natural as it was
    return {"heard": heard[:300], "corrected": corrected, "reason": reason.strip()[:200], "words": words[:3]}


class Tutor:
    """Answers each turn of the learner in Japanese and sends a correction of
    it separately. When the learner talks over the tutor, it stops."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config, lesson: Lesson,
                 llm: Optional[OpenAICompatible] = None) -> None:
        self.room, self.voice, self.config, self.lesson = room, voice, config, lesson
        self.llm = llm or OpenAICompatible(config.llm)
        self.rules = LEVELS.get(lesson.level, LEVELS["beginner"])
        self.slow = False
        self.tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()
        self._history: List[Dict[str, str]] = []
        self._reply: Optional[asyncio.Task[None]] = None
        self._corrections: Set["asyncio.Task[None]"] = set()
        self._last: bytes = b""  # the sound of the last answer, for repeat
        self._segments = 0
        self._greeted = False

    @property
    def speed(self) -> float:
        return round(self.rules.speed * (SLOWER if self.slow else 1.0), 2)

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        if track.participant.identity == self.lesson.learner:
            self.tracks.put_nowait(track)

    async def listen(self) -> None:
        while True:
            track = await self.tracks.get()
            if track.ended:
                continue
            log.info("listening to %s (%s)", track.participant.identity, self.lesson.level)
            if not self._greeted:
                self._greeted = True
                self._reply = asyncio.create_task(self._say(self.rules.greeting))
            await self._listen(track)

    async def _listen(self, track: rtc.RemoteAudioTrack) -> None:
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
                    pcm = silence * 5  # nothing arrives from a muted microphone
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                if heard == "start":
                    await self._interrupt()
                elif isinstance(heard, bytes) and heard:
                    log.info("heard %.1f seconds", len(heard) / 2 / RATE)
                    self._reply = asyncio.create_task(self._answer(heard))
        finally:
            stream.close()

    def on_message(self, message: rtc.Message) -> None:
        """repeat and slow from the learner's page. Anybody with the message
        grant could send this topic: only the learner counts."""
        if message.topic != "tutor.control" or message.sender is None or message.sender.identity != self.lesson.learner:
            return
        try:
            action = json.loads(message.payload).get("action")
        except (ValueError, AttributeError):
            return
        if action == "repeat" and self._last and (self._reply is None or self._reply.done()):
            log.info("repeating the last answer")
            self._reply = asyncio.create_task(self._play(self._last))
        elif action == "slow" and not self.slow:
            self.slow = True
            log.info("speaking slower from now on (%.2f)", self.speed)
            asyncio.create_task(send(self.room, json.dumps({"speed": self.speed}), "tutor.speed", [self.lesson.learner]))

    async def _interrupt(self) -> None:
        if self._reply is not None and not self._reply.done():
            self._reply.cancel()
            dropped = self.voice.clear()
            log.info("interrupted, %.1f seconds not spoken", dropped)
        await self._state("listening")

    async def _answer(self, heard: bytes) -> None:
        try:
            await self._state("thinking")
            text = await self.llm.transcribe(heard, RATE, language="ja")
            if not text:
                return
            log.info("learner said: %s", text)
            await self._transcript(text, self.lesson.learner)
            # The correction runs beside the answer and is not cancelled when the learner talks on.
            task = asyncio.create_task(self._correct(text))
            self._corrections.add(task)
            task.add_done_callback(self._corrections.discard)
            self._history.append({"role": "user", "content": text})
            system = TALK.format(rules=self.rules.rules)
            answer = await self.llm.chat([{"role": "system", "content": system}] + self._history[-HISTORY:])
            if answer:
                self._history.append({"role": "assistant", "content": answer})
                await self._say(answer)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # the lesson goes on
            log.error("no answer: %s", e)
        await self._state("listening")

    async def _correct(self, text: str) -> None:
        prompt = CORRECT.format(rules=self.rules.rules, explain=EXPLAIN.get(self.lesson.explain, "English"))
        try:
            value = parse_json(await self.llm.chat([{"role": "system", "content": prompt},
                                                    {"role": "user", "content": text}]))
        except Exception as e:
            log.info("no correction: %s", e)
            return
        correction = check_correction(value, text)
        if correction is not None:
            await send(self.room, json.dumps(correction, ensure_ascii=False), "corrections", [self.lesson.learner])

    async def _say(self, text: str) -> None:
        log.info("tutor: %s", text)
        await self._transcript(text, None)
        speech = await self.llm.speak(text, RATE, self.speed)
        self._last = speech
        await self._play(speech)

    async def _play(self, pcm: bytes) -> None:
        await self._state("speaking")
        await self.voice.push(pcm)  # sent at the speed it is played
        await self.voice.drain()
        await self._state("listening")

    async def _state(self, state: rtc.AgentState) -> None:
        await send(self.room, json.dumps({"state": state}), rtc.AGENT_STATE_TOPIC)

    async def _transcript(self, text: str, speaker: Optional[str]) -> None:
        self._segments += 1
        try:
            await rtc.send_transcript(self.room, text[:1000], segment=str(self._segments), final=True,
                                      speaker=speaker, language="ja")
        except rtc.RTCError as e:
            log.info("caption not sent: %s", e.code)

    async def close(self) -> None:
        for task in [self._reply, *self._corrections]:
            if task is not None:
                task.cancel()
        await self.llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Japanese tutor",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything. The tutor speaks,
        # listens, and sends captions and corrections as messages.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config, lesson: Lesson) -> None:
    """Joins the lesson and returns when the tutor has been alone in the room
    for LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    # purpleume:excerpt start
    tutor: Optional[Tutor] = None
    early: List[rtc.RemoteAudioTrack] = []  # tracks that arrive before the tutor is ready

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                (tutor.offer if tutor is not None else early.append)(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        if tutor is not None:
            tutor.on_message(message)  # repeat and slow from the learner's page

    room = await rtc.connect(await mint(), subscribe="audio", messages=True,
                             on_event=on_event, on_message=on_message, get_token=mint)
    log.info("joined %s for %s (%s)", room_name, lesson.learner, lesson.level)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        tutor = Tutor(room, voice, config, lesson)
        for track in early:
            tutor.offer(track)
        listening = asyncio.create_task(tutor.listen())
    # purpleume:excerpt end
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            listening.cancel()
            await asyncio.gather(listening, return_exceptions=True)
            await tutor.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    if len(sys.argv) < 3:
        sys.exit("python tutor.py <room> <learner identity> [beginner|intermediate|advanced]")
    level = sys.argv[3] if len(sys.argv) > 3 else "beginner"
    if level not in LEVELS:
        sys.exit("The level is beginner, intermediate or advanced")
    asyncio.run(run(sys.argv[1], config, Lesson(learner=sys.argv[2], level=level)))


if __name__ == "__main__":
    main()
