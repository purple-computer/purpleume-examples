"""An AI mock interviewer in a purpleUMe room.

    python interviewer.py <room> <candidate identity> "<role>" [minutes]

Before the call it asks the language model for an interview plan from the
role and the job description. In the call it asks each question aloud and
sends its text as a message, waits for the answer (longer pauses than a chat
agent, or until the candidate presses "I'm done"), asks the model whether a
follow-up is needed, and keeps to time. At the end it thanks the candidate,
sends a written review as a message and closes the room. server.py starts one
interviewer per interview.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from dataclasses import dataclass, field
from typing import Awaitable, Callable, Dict, List, Optional, Tuple

from purpleume import AccessToken, AsyncClient, Grants, ValidationError, rtc

from llm import LLMConfig, OpenAICompatible, parse_json
from voice import CHUNK, RATE, Utterances, load_env_file, send

log = logging.getLogger("interviewer")

IDENTITY = "interviewer"
GRACE = 3.0  # seconds after an utterance in which the candidate may go on with the same answer
FIRST_WORD = 45.0  # seconds to begin an answer before the interviewer moves on
LONGEST_ANSWER = 180.0  # seconds; a longer answer is cut politely
KINDS = ("behavioural", "technical")

PLAN = (
    "You prepare a {kind} job interview for the role below. Answer with one JSON object and nothing else: "
    '{{"questions": [{{"text": "<a question, one or two sentences>", "points": ["<what a strong answer '
    'covers>", "..."]}}]}}. Write {count} questions that fit about {minutes} minutes, in the order to ask them.'
)
FOLLOW_UP = (
    "You are interviewing a candidate. The question was: {question} A strong answer covers: {points}. "
    'Answer with one JSON object and nothing else: {{"follow_up": "<one short follow-up question about a '
    'point the answer missed, or an empty string when the answer covered the points>"}}.'
)
REVIEW = (
    "You interviewed a candidate for {role}. Below is the interview. Write a short review for the candidate: "
    "for each question one line on what went well and what was missing, then two things to practise. Plain "
    "text, at most 250 words, kind and specific."
)

DEFAULT_PLAN = {
    "behavioural": ["Tell me about yourself and why this role interests you.",
                    "Describe a time you disagreed with a colleague. What did you do?",
                    "Tell me about a project that did not go as planned. What did you learn?"],
    "technical": ["Walk me through a system you built recently and the choices you made.",
                  "How do you find the cause of a bug that only appears in production?",
                  "How would you design a service that has to handle ten times today's traffic?"],
}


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
class Setup:
    candidate: str  # the identity of the candidate; the interviewer listens to nobody else
    role: str
    description: str = ""
    kind: str = "behavioural"
    minutes: int = 10


@dataclass
class Question:
    text: str
    points: List[str] = field(default_factory=list)


def check_plan(value: Dict[str, object], kind: str) -> List[Question]:
    """The questions the model returned, checked; the default plan when there are none."""
    questions: List[Question] = []
    items = value.get("questions")
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict) and isinstance(item.get("text"), str) and item["text"].strip():
            points = [p.strip()[:200] for p in item.get("points") or [] if isinstance(p, str) and p.strip()]
            questions.append(Question(item["text"].strip()[:400], points[:5]))
    return questions[:8] or [Question(q) for q in DEFAULT_PLAN.get(kind, DEFAULT_PLAN["behavioural"])]


def clip(text: str, size: int) -> str:
    """At most ``size`` bytes of UTF-8 (a message carries at most 4096)."""
    data = text.encode()
    return text if len(data) <= size else data[:size].decode(errors="ignore").rstrip() + "..."


class Interviewer:
    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config, setup: Setup,
                 llm: Optional[OpenAICompatible] = None, clock: Callable[[], float] = time.monotonic,
                 close_room: Optional[Callable[[str], Awaitable[None]]] = None) -> None:
        """``llm``, ``clock`` and ``close_room`` are for tests."""
        self.room, self.voice, self.config, self.setup = room, voice, config, setup
        self.llm = llm or OpenAICompatible(config.llm)
        self.close_room = close_room or self._close_room
        self.clock = clock
        self.ends_at = 0.0
        self.record: List[Tuple[str, str]] = []  # (who, what), for the review
        self.heard: "asyncio.Queue[Optional[str]]" = asyncio.Queue()  # text of each utterance; None: "I'm done"
        self.talking = False  # the candidate is in the middle of an utterance
        self._done = False
        self._segments = 0

    def remaining(self) -> float:
        return max(0.0, self.ends_at - self.clock())

    async def plan(self) -> List[Question]:
        count = max(3, min(8, self.setup.minutes // 3))
        prompt = PLAN.format(kind=self.setup.kind, count=count, minutes=self.setup.minutes)
        role = "Role: %s\nJob description:\n%s" % (self.setup.role, self.setup.description or "(none)")
        try:
            return check_plan(parse_json(await self.llm.chat([{"role": "system", "content": prompt},
                                                               {"role": "user", "content": role}])), self.setup.kind)
        except Exception as e:
            log.info("default plan: %s", e)
            return check_plan({}, self.setup.kind)

    # purpleume:excerpt start
    async def interview(self) -> None:
        """The whole interview, from the greeting to the review."""
        questions = await self.plan()
        self.ends_at = self.clock() + self.setup.minutes * 60
        await self.say("Hello, and thank you for coming. This is a practice interview for %s, with %d questions. "
                       "Take your time, and press I'm done when you have finished an answer." % (self.setup.role, len(questions)))
        for n, question in enumerate(questions, 1):
            if self.remaining() < 30:
                break
            await self.ask(question.text, n, len(questions), follow_up=False)
            answer = await self.answer()
            # One follow-up at most, and none when time is short.
            if answer and self.remaining() > self.setup.minutes * 60 * 0.25:
                follow_up = await self.follow_up(question, answer)
                if follow_up:
                    await self.ask(follow_up, n, len(questions), follow_up=True)
                    await self.answer()
        await self.say("That is all from me. Thank you; your review is on the screen in a moment.")
        review = await self.review()
        await send(self.room, json.dumps({"text": clip(review, 3500)}), "interview.review", [self.setup.candidate])
        await asyncio.sleep(2)  # the message is on its way; then the room ends for everybody
        await self.close_room(self.room.name)

    async def ask(self, text: str, n: int, total: int, follow_up: bool) -> None:
        card = {"n": n, "total": total, "text": text, "followUp": follow_up, "remaining": round(self.remaining())}
        await send(self.room, json.dumps(card), "interview.question", [self.setup.candidate])
        await self.say(text)
    # purpleume:excerpt end

    async def _close_room(self, name: str) -> None:
        async with AsyncClient(self.config.api_secret) as api:
            await api.rooms.close(name)

    async def answer(self) -> str:
        """What the candidate says until they press I'm done, pause for GRACE
        seconds after an utterance, or run out of LONGEST_ANSWER seconds."""
        while not self.heard.empty():
            self.heard.get_nowait()  # what was said while the interviewer spoke
        self._done = False
        parts: List[str] = []
        started = self.clock()
        while self.remaining() > 0:
            left = LONGEST_ANSWER - (self.clock() - started)
            wait = min(left, GRACE if parts else FIRST_WORD)
            if wait <= 0:
                break
            try:
                text = await asyncio.wait_for(self.heard.get(), wait)
            except asyncio.TimeoutError:
                if self.talking and left > 0:
                    continue  # still speaking: the utterance is not over
                break
            if text is None:
                break  # I'm done
            parts.append(text)
        answer = " ".join(parts)
        if not answer:
            log.info("no answer; moving on")
        return answer

    async def follow_up(self, question: Question, answer: str) -> str:
        prompt = FOLLOW_UP.format(question=question.text, points="; ".join(question.points) or "a clear, concrete example")
        try:
            value = parse_json(await self.llm.chat([{"role": "system", "content": prompt},
                                                    {"role": "user", "content": answer}]))
        except Exception as e:
            log.info("no follow-up: %s", e)
            return ""
        text = value.get("follow_up")
        return text.strip()[:300] if isinstance(text, str) else ""

    async def review(self) -> str:
        interview = "\n".join("%s: %s" % (who, text) for who, text in self.record)
        try:
            return await self.llm.chat([{"role": "system", "content": REVIEW.format(role=self.setup.role)},
                                        {"role": "user", "content": interview}]) or "No review this time."
        except Exception as e:
            log.error("no review: %s", e)
            return "The review could not be written this time."

    async def say(self, text: str) -> None:
        self.record.append(("Interviewer", text))
        await self._transcript(text, None)
        try:
            speech = await self.llm.speak(text, RATE)
        except Exception as e:  # the question is on the screen anyway
            log.error("not spoken: %s", e)
            return
        await self._state("speaking")
        await self.voice.push(speech)
        await self.voice.drain()
        await self._state("listening")

    def on_message(self, message: rtc.Message) -> None:
        """I'm done, from the candidate's page only."""
        if message.topic == "interview.done" and message.sender is not None and message.sender.identity == self.setup.candidate:
            self._done = True

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        stream = track.stream(RATE)
        utterances = Utterances(RATE, self.config.level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while True:
                if self._done:
                    self._done = False
                    await self._heard(utterances.finish())
                    self.heard.put_nowait(None)
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not utterances.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from a muted microphone
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                self.talking = utterances.talking
                if isinstance(heard, bytes):
                    await self._heard(heard)
        finally:
            stream.close()

    async def _heard(self, pcm: bytes) -> None:
        if not pcm:
            return
        try:
            text = await self.llm.transcribe(pcm, RATE)
        except Exception as e:
            log.error("not transcribed: %s", e)
            return
        if text:
            log.info("candidate: %s", text)
            self.record.append(("Candidate", text))
            await self._transcript(text, self.setup.candidate)
            self.heard.put_nowait(text)

    async def _state(self, state: rtc.AgentState) -> None:
        await send(self.room, json.dumps({"state": state}), rtc.AGENT_STATE_TOPIC)

    async def _transcript(self, text: str, speaker: Optional[str]) -> None:
        self._segments += 1
        try:
            await rtc.send_transcript(self.room, text[:1000], segment=str(self._segments), final=True, speaker=speaker)
        except rtc.RTCError as e:
            log.info("caption not sent: %s", e.code)

    async def close(self) -> None:
        await self.llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Interviewer",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="720p",  # the candidate is on camera
        # Written out: a token without grants allows everything. The interviewer
        # speaks, hears the candidate, and sends the questions and the review.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config, setup: Setup) -> None:
    """Joins the interview and returns when it is over, when the candidate
    has left, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    interviewer: Optional[Interviewer] = None
    tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if (isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack)
                and event.publication.source == "microphone" and event.track.participant.identity == setup.candidate):
            tracks.put_nowait(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        if interviewer is not None:
            interviewer.on_message(message)

    # The interviewer hears audio only: the camera is for the candidate's practice.
    room = await rtc.connect(await mint(), subscribe="audio", messages=True,
                             on_event=on_event, on_message=on_message, get_token=mint)
    log.info("joined %s for %s (%s)", room_name, setup.candidate, setup.role)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        interviewer = Interviewer(room, voice, config, setup)
        tasks: List["asyncio.Task[None]"] = []
        try:
            track = await asyncio.wait_for(tracks.get(), 120)  # the candidate's microphone
            tasks.append(asyncio.create_task(interviewer.listen(track)))
            tasks.append(asyncio.create_task(interviewer.interview()))
            while room.state != "disconnected" and not tasks[1].done() and room.participant(setup.candidate) is not None:
                await asyncio.sleep(1)
            if tasks[1].done() and tasks[1].exception() is not None:
                log.error("the interview stopped: %s", tasks[1].exception())
        except asyncio.TimeoutError:
            log.info("the candidate did not come")
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await interviewer.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    if len(sys.argv) < 4:
        sys.exit('python interviewer.py <room> <candidate identity> "<role>" [minutes]')
    minutes = int(sys.argv[4]) if len(sys.argv) > 4 else 10
    asyncio.run(run(sys.argv[1], config, Setup(candidate=sys.argv[2], role=sys.argv[3], minutes=minutes)))


if __name__ == "__main__":
    main()
