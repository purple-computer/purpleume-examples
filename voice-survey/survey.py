"""The survey: its questions, turning a reply into a typed value, and where
the answers are kept.

A reply is parsed by rules first (numbers, number words, yes and no, the
choices). Only what the rules cannot read goes to a language model, when one
is configured; the model must answer with a value of the question's type or
"unclear".
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import httpx

TYPES = ("rating", "choice", "yesno", "number", "text")


class Unclear(Exception):
    """The reply does not hold a value of the question's type."""


@dataclass(frozen=True)
class Question:
    id: str
    type: str
    text: str
    choices: Tuple[str, ...] = ()
    min: Optional[float] = None
    max: Optional[float] = None

    def hint(self) -> str:
        """How to answer, for the second time the question is asked."""
        if self.type == "rating":
            return "Please answer with a number from %d to %d." % (self.min or 1, self.max or 5)
        if self.type == "choice":
            return "Please choose one of: " + ", ".join(self.choices) + "."
        if self.type == "yesno":
            return "Please answer yes or no."
        if self.type == "number":
            return "Please answer with a number."
        return "Please say a few words."

    def show(self, value: Any) -> str:
        """The value as the page shows it back."""
        if self.type == "yesno":
            return "yes" if value else "no"
        if self.type == "rating":
            return "%d of %d" % (value, self.max or 5)
        return str(value)


@dataclass(frozen=True)
class Survey:
    id: str
    title: str
    intro: str
    outro: str
    questions: Tuple[Question, ...]

    @classmethod
    def load(cls, path: str) -> "Survey":
        with open(path, encoding="utf-8") as f:
            return cls.parse(json.load(f))

    @classmethod
    def parse(cls, raw: Dict[str, Any]) -> "Survey":
        """Raises ValueError that says what is wrong."""
        qs: List[Question] = []
        for i, q in enumerate(raw.get("questions") or []):
            kind = q.get("type")
            if kind not in TYPES:
                raise ValueError("question %d: type must be one of %s" % (i + 1, ", ".join(TYPES)))
            if not q.get("id") or not q.get("text"):
                raise ValueError("question %d: needs an id and a text" % (i + 1))
            choices = tuple(str(c).lower() for c in q.get("choices") or [])
            if kind == "choice" and len(choices) < 2:
                raise ValueError("question %s: a choice needs at least two choices" % q["id"])
            qs.append(Question(str(q["id"]), kind, str(q["text"]), choices, q.get("min"), q.get("max")))
        if not qs or len({q.id for q in qs}) != len(qs):
            raise ValueError("a survey needs questions with different ids")
        return cls(str(raw.get("id") or "survey"), str(raw.get("title") or ""), str(raw.get("intro") or ""), str(raw.get("outro") or ""), tuple(qs))


NUMBER_WORDS = {
    "zero": 0, "none": 0, "no one": 0, "nobody": 0, "one": 1, "a single": 1, "two": 2, "three": 3, "four": 4,
    "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
    "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "hundred": 100, "a hundred": 100,
}
YES = ("yes", "yeah", "yep", "sure", "definitely", "of course", "absolutely")
NO = ("no", "nope", "not really", "never", "i would not", "i wouldn't")


def _number(text: str) -> Optional[float]:
    t = text.lower()
    m = re.search(r"-?\d+(?:[.,]\d+)?", t)
    if m:
        return float(m.group().replace(",", "."))
    found = [(t.find(w), n) for w, n in NUMBER_WORDS.items() if re.search(r"\b%s\b" % re.escape(w), t)]
    return float(min(found)[1]) if found else None


def parse_answer(q: Question, text: str) -> Any:
    """The value of a reply, by rules. Raises Unclear."""
    t = " ".join(text.lower().split()).strip(" .!?")
    if not t:
        raise Unclear()
    if q.type == "text":
        return text.strip()[:1000]
    if q.type == "yesno":
        no = any(re.search(r"\b%s\b" % re.escape(w), t) for w in NO)
        yes = any(re.search(r"\b%s\b" % re.escape(w), t) for w in YES)
        if yes != no:
            return yes
        raise Unclear()
    if q.type == "choice":
        hits = [c for c in q.choices if re.search(r"\b%s\b" % re.escape(c), t)]
        if len(hits) == 1:
            return hits[0]
        raise Unclear()
    n = _number(t)
    if n is None:
        raise Unclear()
    if q.type == "rating":
        if n != int(n) or not (q.min or 1) <= n <= (q.max or 5):
            raise Unclear()
        return int(n)
    if (q.min is not None and n < q.min) or (q.max is not None and n > q.max):
        raise Unclear()
    return int(n) if n == int(n) else n


EXTRACT_PROMPT = (
    "You read one spoken answer to a survey question and return JSON only: {\"value\": ...} with a value of the "
    "requested type, or {\"value\": \"unclear\"} when the answer does not contain one. Never guess."
)


class Extractor:
    """The language model for replies the rules cannot read (OpenAI-style
    /chat/completions). Its value goes through parse_answer again, so it can
    only return what the rules accept."""

    def __init__(self, base_url: str, model: str, api_key: Optional[str], transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        headers = {"authorization": "Bearer " + api_key} if api_key else {}
        self.model = model
        self._http = httpx.AsyncClient(base_url=base_url.rstrip("/") + "/", headers=headers, timeout=30, transport=transport)

    async def extract(self, q: Question, text: str) -> Any:
        kind = {"rating": "an integer from %s to %s" % (q.min or 1, q.max or 5), "choice": "one of " + json.dumps(list(q.choices)),
                "yesno": "true or false", "number": "a number", "text": "a string"}[q.type]
        messages = [
            {"role": "system", "content": EXTRACT_PROMPT},
            {"role": "user", "content": "Question: %s\nType: %s\nAnswer: %s" % (q.text, kind, text)},
        ]
        try:
            res = await self._http.post("chat/completions", json={"model": self.model, "messages": messages})
            res.raise_for_status()
            content = str(res.json()["choices"][0]["message"]["content"] or "")
            value = json.loads(content[content.find("{"): content.rfind("}") + 1])["value"]
        except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError):
            raise Unclear() from None
        if value == "unclear" or value is None:
            raise Unclear()
        if q.type == "yesno" and isinstance(value, bool):
            return value
        return parse_answer(q, str(value))

    async def close(self) -> None:
        await self._http.aclose()


class Store:
    """Responses and answers in SQLite. One row per answer, written as soon
    as it is known, so a respondent who leaves halfway leaves partial results."""

    def __init__(self, path: str) -> None:
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._lock = threading.Lock()
        with self._lock, self._db:
            self._db.executescript(
                """
                CREATE TABLE IF NOT EXISTS responses (
                  id TEXT PRIMARY KEY, survey TEXT NOT NULL, room TEXT NOT NULL,
                  started_at REAL NOT NULL, finished_at REAL, status TEXT NOT NULL DEFAULT 'started');
                CREATE TABLE IF NOT EXISTS answers (
                  response_id TEXT NOT NULL REFERENCES responses(id), question_id TEXT NOT NULL,
                  value TEXT, reply TEXT NOT NULL, how TEXT NOT NULL, at REAL NOT NULL,
                  PRIMARY KEY (response_id, question_id));
                """
            )

    def start(self, response_id: str, survey_id: str, room: str) -> None:
        with self._lock, self._db:
            self._db.execute("INSERT INTO responses (id, survey, room, started_at) VALUES (?, ?, ?, ?)", (response_id, survey_id, room, time.time()))

    def answer(self, response_id: str, question_id: str, value: Any, reply: str, how: str) -> None:
        """``value`` None means skipped. ``how``: rules, model, skipped."""
        with self._lock, self._db:
            self._db.execute(
                "INSERT OR REPLACE INTO answers VALUES (?, ?, ?, ?, ?, ?)",
                (response_id, question_id, None if value is None else json.dumps(value), reply, how, time.time()),
            )

    def finish(self, response_id: str, status: str) -> None:
        """``status``: complete, or partial when the respondent left first."""
        with self._lock, self._db:
            self._db.execute("UPDATE responses SET status = ?, finished_at = ? WHERE id = ? AND status = 'started'", (status, time.time(), response_id))

    def rows(self, survey: Survey) -> List[Dict[str, Any]]:
        """One dict per response: id, status, then each question's value."""
        with self._lock:
            responses = self._db.execute("SELECT id, status, started_at FROM responses WHERE survey = ? ORDER BY started_at", (survey.id,)).fetchall()
            answers = self._db.execute("SELECT response_id, question_id, value FROM answers").fetchall()
        by: Dict[str, Dict[str, Any]] = {}
        for rid, qid, value in answers:
            by.setdefault(rid, {})[qid] = None if value is None else json.loads(value)
        return [{"response": rid, "status": status, **{q.id: by.get(rid, {}).get(q.id) for q in survey.questions}} for rid, status, _ in responses]

    def close(self) -> None:
        self._db.close()
