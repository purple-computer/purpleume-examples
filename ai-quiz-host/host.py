"""An AI quiz host for a live show in a purpleUMe room.

    python host.py <room>

The host is a voice. For each question of questions.json it sends the card
(topic quiz.question), reads the question aloud, opens answering (quiz.open)
and closes it when the time is up (quiz.close). Contestants answer with
messages on quiz.answer; the host takes the first answer of each contestant
that arrives while the question is open. Scores are counted in code
(Scores), and the language model only writes a line about the numbers it is
given. The producer may pause, skip or add time with messages on
quiz.control. server.py starts the host when the producer presses Start.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Dict, List, Optional

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLMConfig, OpenAICompatible
from voice import RATE, load_env_file, send

log = logging.getLogger("host")

IDENTITY = "host"
PRODUCER = "producer"
CONTESTANT = "contestant-"  # the start of every contestant's identity
LETTERS = "ABCD"
BONUS = 10  # seconds that "add time" gives

BANTER = (
    "You are the lively host of a live quiz show. Write one or two short spoken sentences about the result "
    "below, to keep the show going. Use only the names and numbers given; do not repeat the question, do "
    "not state the answer, no lists, no emoji."
)


@dataclass(frozen=True)
class Question:
    id: str
    text: str
    choices: List[str]
    answer: int  # index into choices

    def card(self, n: int, total: int, seconds: int) -> Dict[str, object]:
        """What every page shows; the answer stays with the host until quiz.close."""
        return {"id": self.id, "n": n, "total": total, "text": self.text, "choices": self.choices, "seconds": seconds}


def load_questions(path: Path) -> List[Question]:
    """Raises ValueError for a file that is not a list of questions with four choices."""
    try:
        items = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ValueError("cannot read %s: %s" % (path, e)) from None
    questions: List[Question] = []
    for item in items if isinstance(items, list) else []:
        try:
            q = Question(str(item["id"]), str(item["text"]), [str(c) for c in item["choices"]], int(item["answer"]))
        except (KeyError, TypeError, ValueError):
            raise ValueError("%s: every question needs id, text, choices and answer" % path) from None
        if len(q.choices) != 4 or not 0 <= q.answer < 4:
            raise ValueError("%s: question %s needs four choices and an answer from 0 to 3" % (path, q.id))
        questions.append(q)
    if not questions:
        raise ValueError("%s has no questions" % path)
    return questions


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
    questions: List[Question]
    seconds: int = 15  # to answer each question

    @classmethod
    def from_env(cls, env: Dict[str, str], here: Path = Path(".")) -> "Config":
        """Raises ValueError with what is missing or wrong."""
        secret = env.get("PURPLEUME_API_SECRET", "")
        if not secret:
            raise ValueError("Set PURPLEUME_API_SECRET (see .env.example).")
        try:
            AccessToken(secret)
        except ValidationError:
            raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        try:
            seconds = int(env.get("QUIZ_SECONDS") or 15)
        except ValueError:
            raise ValueError("QUIZ_SECONDS must be a whole number") from None
        if not 5 <= seconds <= 120:
            raise ValueError("QUIZ_SECONDS must be between 5 and 120")
        questions = load_questions(here / (env.get("QUIZ_QUESTIONS_FILE") or "questions.json"))
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), questions=questions, seconds=seconds)


@dataclass
class Scores:
    """The scoreboard, counted in code: one point for each right answer."""

    points: Dict[str, int] = field(default_factory=dict)
    names: Dict[str, str] = field(default_factory=dict)

    def score(self, question: Question, answers: Dict[str, int]) -> List[str]:
        """Adds the points of one question; returns who was right."""
        right = [who for who, choice in answers.items() if choice == question.answer]
        for who in answers:
            self.points.setdefault(who, 0)
        for who in right:
            self.points[who] += 1
        return right

    def table(self) -> List[Dict[str, object]]:
        rows = [{"identity": who, "name": self.names.get(who, who), "score": n} for who, n in self.points.items()]
        return sorted(rows, key=lambda r: (-int(r["score"]), str(r["name"])))  # type: ignore[call-overload]


class Show:
    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config,
                 llm: Optional[OpenAICompatible] = None, clock: Callable[[], float] = time.monotonic) -> None:
        self.room, self.voice, self.config = room, voice, config
        self.llm = llm or OpenAICompatible(config.llm)
        self.clock = clock
        self.scores = Scores()
        self.open: Optional[Question] = None  # the question being answered
        self.deadline = 0.0
        self.answers: Dict[str, int] = {}
        self.paused = False
        self.skip = False
        self._segments = 0

    def on_message(self, message: rtc.Message) -> None:
        """Answers from contestants, and pause, resume, skip and add time from
        the producer. Anyone with the message grant could send any topic: the
        sender's identity decides what counts."""
        who = message.sender.identity if message.sender is not None else ""
        try:
            body = json.loads(message.payload)
        except ValueError:
            return
        if not isinstance(body, dict):
            return
        if message.topic == "quiz.answer" and who.startswith(CONTESTANT):
            choice = body.get("choice")
            question = self.open
            # Late (by the host's clock, not the contestant's), twice, or for another question: ignored.
            if (question is None or body.get("id") != question.id or who in self.answers
                    or self.clock() > self.deadline or not isinstance(choice, int) or not 0 <= choice < 4):
                return
            self.answers[who] = choice
            participant = self.room.participant(who)
            self.scores.names[who] = (participant.name if participant is not None and participant.name else who)[:40]
        elif message.topic == "quiz.control" and who == PRODUCER:
            action = body.get("action")
            if action == "pause":
                self.paused = True
            elif action == "resume":
                self.paused = False
            elif action == "skip":
                self.skip = True
            elif action == "time" and self.open is not None:
                self.deadline += BONUS
                asyncio.create_task(send(self.room, json.dumps(
                    {"id": self.open.id, "seconds": round(self.deadline - self.clock())}), "quiz.open"))

    # purpleume:excerpt start
    async def ask(self, question: Question, n: int, total: int) -> None:
        """One question: card, voice, answers until the deadline, result."""
        await send(self.room, json.dumps(question.card(n, total, self.config.seconds)), "quiz.question")
        choices = " ".join("%s: %s." % (LETTERS[i], c) for i, c in enumerate(question.choices))
        await self.say("Question %d. %s %s" % (n, question.text, choices))
        self.answers, self.skip = {}, False
        self.open, self.deadline = question, self.clock() + self.config.seconds
        await send(self.room, json.dumps({"id": question.id, "seconds": self.config.seconds}), "quiz.open")
        while self.clock() < self.deadline and not self.skip:
            await asyncio.sleep(0.2)
        self.open = None
        await send(self.room, json.dumps({"id": question.id, "answer": question.answer}), "quiz.close")
        if self.skip:
            await self.say("Let's skip that one.")
            return
        right = self.scores.score(question, self.answers)
        answer = "The answer is %s: %s." % (LETTERS[question.answer], question.choices[question.answer])
        line = await self.banter("%d of %d contestants answered right: %s. Leader: %s." % (
            len(right), len(self.answers), ", ".join(self.scores.names.get(w, w) for w in right) or "nobody",
            self.leader() or "nobody yet"))
        await self.say(answer + " " + line)
        await send(self.room, json.dumps({"scores": self.scores.table()}), "quiz.scores")
    # purpleume:excerpt end

    async def run(self) -> Dict[str, object]:
        await self.say("Good evening, and welcome to quiz night! %d questions, %d seconds each. Good luck!" % (
            len(self.config.questions), self.config.seconds))
        total = len(self.config.questions)
        for n, question in enumerate(self.config.questions, 1):
            while self.paused:
                await asyncio.sleep(0.5)
            await self.ask(question, n, total)
        winner = self.leader()
        await self.say("That's the end of the show! " + ("Our winner is %s. " % winner if winner else "") + "Thank you for playing.")
        result = {"scores": self.scores.table(), "winner": winner}
        await send(self.room, json.dumps(result), "quiz.end")
        return result

    def leader(self) -> Optional[str]:
        table = self.scores.table()
        if not table or table[0]["score"] == 0 or (len(table) > 1 and table[1]["score"] == table[0]["score"]):
            return None  # nobody, or a tie
        return str(table[0]["name"])

    async def banter(self, result: str) -> str:
        """A line about the numbers. The facts come from the code, never from the model."""
        try:
            line = await self.llm.chat([{"role": "system", "content": BANTER}, {"role": "user", "content": result}])
        except Exception as e:
            log.info("no banter: %s", e)
            line = ""
        return line[:300] or "On to the next one!"

    async def say(self, text: str) -> None:
        log.info("host: %s", text)
        self._segments += 1
        await send(self.room, json.dumps({"segment": str(self._segments), "text": text[:1000], "final": True}),
                   rtc.TRANSCRIPT_TOPIC)  # the captions, for viewers without sound
        try:
            speech = await self.llm.speak(text, RATE)
        except Exception as e:  # the show goes on with the captions
            log.error("not spoken: %s", e)
            return
        await self.voice.push(speech)
        await self.voice.drain()

    async def close(self) -> None:
        await self.llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Quiz host",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        # Written out: a token without grants allows everything. The host speaks
        # and sends messages; it does not need to see or hear anyone.
        grants=Grants(publish=True, subscribe=False, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config, results: Optional[Path] = None) -> None:
    """Joins the show, hosts every question, and leaves. The scores of the
    show are appended to ``results`` as one JSON line."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    show: Optional[Show] = None

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        if show is not None:
            show.on_message(message)

    room = await rtc.connect(await mint(), subscribe="none", messages=True, on_message=on_message, get_token=mint)
    log.info("joined %s", room_name)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        show = Show(room, voice, config)
        try:
            result = await show.run()
            if results is not None:
                with results.open("a", encoding="utf-8") as f:
                    f.write(json.dumps({"room": room_name, "at": int(time.time()), **result}) + "\n")
        finally:
            await show.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1] if len(sys.argv) > 1 else "quiz-night", config))


if __name__ == "__main__":
    main()
