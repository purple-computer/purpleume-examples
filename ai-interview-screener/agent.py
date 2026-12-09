"""An AI interviewer for first-round screening in a purpleUMe room.

    python agent.py [room]

It greets the candidate, asks the questions of questions.json one by one,
listens to each answer until the candidate pauses or presses "I have finished",
and after the last answer asks the model for a summary for the recruiter
(screener.py), which it saves to SUMMARY_DIR. server.py starts one for every
interview of its page; run this file on its own to send the interviewer into a
room of your own application.
"""

from __future__ import annotations

import array
import asyncio
import json
import logging
import math
import os
import re
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Dict, List, Optional, Set, Tuple, Union

from purpleume import AccessToken, Grants, ValidationError, rtc

from screener import Plan, Screener, ScreenerConfig
from speech import Speech, SpeechConfig

log = logging.getLogger("agent")

RATE = 24000  # Hz: what the agent hears and speaks, 16-bit mono PCM
CHUNK = 0.02  # seconds in one chunk of a stream
IDENTITY = "interviewer"
LEAVE_AFTER = 30.0  # seconds alone in the room before the agent leaves
ANSWER_PAUSE = 3.0  # seconds of quiet after speech that end an answer
ANSWER_LIMIT = 180.0  # seconds for one answer at most
HERE = Path(__file__).resolve().parent


@dataclass(frozen=True)
class Config:
    api_secret: str
    screener: ScreenerConfig
    speech: SpeechConfig
    plan: Plan
    summaries: Path = field(default=HERE / "summaries")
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
        plan = Plan.load(HERE / "questions.json")
        summaries = Path(env.get("SUMMARY_DIR") or HERE / "summaries")
        return cls(api_secret=secret, screener=ScreenerConfig.from_env(env), speech=SpeechConfig.from_env(env),
                   plan=plan, summaries=summaries, level=level)


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts 16-bit mono PCM into utterances by loudness. Feed it chunks of
    about 20 ms; it returns "start" when somebody begins to speak, the sound
    of the utterance when they have stopped, and None otherwise."""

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

    def feed(self, pcm: bytes) -> Optional[Union[str, bytes]]:
        seconds = len(pcm) / 2 / self.rate
        loud = rms(pcm) >= self.level
        self._sound += pcm
        if not self._talking:
            self._loud = self._loud + 1 if loud else 0
            del self._sound[: max(0, len(self._sound) - int(self.BEFORE * self.rate) * 2)]
            if self._loud >= self.START:
                self._talking, self._quiet, self._spoken = True, 0.0, self._loud * seconds
                return "start"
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


SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=[。！？])")


def sentences(text: str) -> List[str]:
    """The answer in sentences, so the first one is spoken while the next is made."""
    return [s.strip() for s in SENTENCE_END.split(text) if s.strip()]


GREETING = ("Hello {name}, thank you for joining. I am an AI interviewer for the role of {job}. "
            "I will ask {count} questions and pass a summary of your answers to the recruiter, who decides on the next step. "
            "Take your time, and press I have finished when you are done with an answer.")
CLOSING = "Thank you, that was the last question. The recruiter will read your answers and get back to you."


def save_summary(directory: Path, room: str, record: Dict[str, Any]) -> Path:
    """One JSON file per interview; written whole, then renamed, so a reader
    never sees half a file."""
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / (room + ".json")
    partial = path.with_suffix(".partial")
    partial.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(partial, path)
    return path


class Agent:
    """Interviews the first person whose microphone arrives. Everything they
    say while a question is open becomes part of that answer."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config,
                 speech: Optional[Speech] = None, screener: Optional[Screener] = None) -> None:
        self.room, self.voice, self.config = room, voice, config
        self.speech = speech or Speech(config.speech)
        self.screener = screener or Screener(config.screener)
        self.candidate: Optional[rtc.Participant] = None
        self.answers: List[Tuple[str, str]] = []
        self._present = asyncio.Event()  # the candidate's microphone has arrived
        self._finished = asyncio.Event()  # the candidate pressed "I have finished"
        self._parts: List[str] = []  # what was heard of the open answer
        self._talking = False
        self._pending = 0  # utterances still being transcribed
        self._last = time.monotonic()  # the last time something was said or heard
        self._tasks: Set["asyncio.Task[None]"] = set()
        self._segments = 0

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        if self.candidate is not None and track.participant.identity != self.candidate.identity:
            return  # one candidate per interview
        self.candidate = track.participant
        self._present.set()
        self._start(self._listen(track))

    def on_message(self, message: rtc.Message) -> None:
        """The candidate's page sends interview.next for "I have finished"."""
        if message.topic == "interview.next" and message.sender is not None and self.candidate is not None \
                and message.sender.identity == self.candidate.identity:
            self._finished.set()

    def _start(self, work: Awaitable[None]) -> None:
        task: "asyncio.Task[None]" = asyncio.ensure_future(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _listen(self, track: rtc.RemoteAudioTrack) -> None:
        log.info("listening to %s", track.participant.identity)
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
                if heard is None:
                    continue
                self._talking, self._last = heard == "start", time.monotonic()
                if isinstance(heard, bytes) and heard:
                    log.info("heard %.1f seconds", len(heard) / 2 / RATE)
                    self._start(self._hear(heard))
        finally:
            stream.close()

    async def _hear(self, heard: bytes) -> None:
        self._pending += 1
        try:
            said = (await self.speech.transcribe(heard, RATE)).strip()
            if said and self.candidate is not None:
                self._parts.append(said)
                await self._transcript(said, self.candidate.identity)
        except Exception as e:
            log.error("not transcribed: %s", e)
        finally:
            self._pending -= 1
            self._last = time.monotonic()

    async def _answer(self) -> str:
        """Waits until the candidate pauses after speaking, presses "I have
        finished", or runs out of time; returns what they said."""
        started = time.monotonic()
        while True:
            await asyncio.sleep(0.2)
            if self._pending:
                continue
            quiet = time.monotonic() - self._last
            if self._finished.is_set() or (self._parts and not self._talking and quiet >= ANSWER_PAUSE):
                break
            if time.monotonic() - started >= ANSWER_LIMIT:
                break
        answer = " ".join(self._parts)
        self._parts.clear()
        self._finished.clear()
        return answer

    # purpleume:excerpt start
    async def interview(self) -> None:
        plan = self.config.plan
        await self._present.wait()
        name = self.candidate.name if self.candidate is not None and self.candidate.name else "there"
        await self._say(GREETING.format(name=name, job=plan.job, count=len(plan.questions)))
        for number, question in enumerate(plan.questions, 1):
            progress = {"question": number, "of": len(plan.questions)}
            await self._send(self.room.send_message(json.dumps(progress), topic="interview.progress"))
            # The answer starts with the question: a candidate may begin before it ends.
            self._parts.clear()
            self._finished.clear()
            await self._say(question)
            self._last = time.monotonic()
            await self._state("listening")
            self.answers.append((question, await self._answer()))
        await self._say(CLOSING)
        await self._state("thinking")
        summary = await self.screener.summarize(plan, self.answers)
        record = {"room": self.room.name, "candidate": name, "identity": self.candidate.identity if self.candidate else "",
                  "job": plan.job, "finished_at": int(time.time()), **summary}
        path = save_summary(self.config.summaries, self.room.name, record)
        log.info("summary saved to %s", path.name)
        await self._send(self.room.send_message(json.dumps({"saved": True}), topic="interview.done"))

    # purpleume:excerpt end

    async def _say(self, text: str) -> None:
        """Speaks sentence by sentence; the captions grow with the sound."""
        spoken: List[str] = []
        segment = self._next_segment()
        try:
            for sentence in sentences(text):
                pcm = await self.speech.speak(sentence, RATE)
                if not spoken:
                    await self._state("speaking")
                spoken.append(sentence)
                await self.voice.push(pcm)  # queued: it plays while the next sentence is made
                await self._transcript(" ".join(spoken), None, segment=segment, final=False)
            await self.voice.drain()
        finally:
            if spoken:
                await self._transcript(" ".join(spoken), None, segment=segment, final=True)

    # What the agent is doing and what was said, as room messages with the
    # forms the SDK documents (topics agent.state and transcript).

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    def _next_segment(self) -> str:
        self._segments += 1
        return str(self._segments)

    async def _transcript(self, text: str, speaker: Optional[str], segment: Optional[str] = None, final: bool = True) -> None:
        await self._send(rtc.send_transcript(self.room, text[:1000], segment=segment or self._next_segment(),
                                             final=final, speaker=speaker))

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)

    async def close(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        await self.speech.close()
        await self.screener.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="AI interviewer",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when the interview is over, when the agent
    has been alone in it for LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    agent: Optional[Agent] = None
    early: List[rtc.RemoteAudioTrack] = []

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                (agent.offer if agent is not None else early.append)(event.track)
        elif isinstance(event, rtc.Disconnected):
            why = event.error.reason if event.error is not None and event.error.reason else None
            log.info("left %s: %s%s", room_name, event.reason, f" ({why})" if why else "")

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        if agent is not None:
            agent.on_message(message)

    room = await asyncio.wait_for(rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event,
                                              on_message=on_message, get_token=mint), 30)
    log.info("joined %s for %s, summary from %s", room_name, config.plan.job, config.screener.model)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        agent = Agent(room, voice, config)
        for track in early:
            agent.offer(track)
        interviewing = asyncio.create_task(agent.interview())
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER and not interviewing.done():
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
            if interviewing.done() and interviewing.exception() is not None:
                log.error("the interview stopped: %s", interviewing.exception())
            elif not interviewing.done():
                # The candidate left before the end: save what there is for the recruiter.
                interviewing.cancel()
                await asyncio.gather(interviewing, return_exceptions=True)
                if agent.answers:
                    record = {"room": room_name, "candidate": agent.candidate.name if agent.candidate else "",
                              "identity": agent.candidate.identity if agent.candidate else "", "job": config.plan.job,
                              "finished_at": int(time.time()), "incomplete": True, "summary": "",
                              "answers": [{"question": q, "answer": a, "notes": ""} for q, a in agent.answers], "follow_up": []}
                    save_summary(config.summaries, room_name, record)
        finally:
            interviewing.cancel()
            await asyncio.gather(interviewing, return_exceptions=True)
            await agent.close()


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
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1] if len(sys.argv) > 1 else "screening", config))


if __name__ == "__main__":
    main()
