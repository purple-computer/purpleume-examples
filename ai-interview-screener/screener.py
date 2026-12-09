"""The interview plan (questions.json) and the summary for the recruiter: one
request to an OpenAI-compatible /chat/completions after the last answer.

The summary describes what the candidate said. It has no score and no
recommendation: a person reads the answers and decides.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx

PROMPT = (
    "You help a recruiter review a first-round screening interview for the job: {job}. "
    "Summarise what the candidate said, using only their answers. Do not score, rank or recommend, and do not "
    "guess anything about the candidate that they did not say (age, origin, health, family, and so on). "
    "Answer with a JSON object only: {{\"summary\": \"three to five sentences\", "
    "\"answers\": [{{\"question\": \"...\", \"notes\": \"one or two sentences\"}}], "
    "\"follow_up\": [\"questions a person could ask in the next round\"]}}."
)


@dataclass(frozen=True)
class Plan:
    job: str
    questions: Tuple[str, ...]

    @classmethod
    def load(cls, path: Path) -> "Plan":
        """Raises ValueError when the file is not what the interviewer needs."""
        try:
            body = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            raise ValueError("Cannot read %s: %s" % (path.name, e)) from None
        job, questions = body.get("job") if isinstance(body, dict) else None, body.get("questions") if isinstance(body, dict) else None
        if not isinstance(job, str) or not job.strip():
            raise ValueError("%s needs a \"job\"" % path.name)
        if not isinstance(questions, list) or not 1 <= len(questions) <= 12 or not all(isinstance(q, str) and q.strip() for q in questions):
            raise ValueError("%s needs 1 to 12 \"questions\"" % path.name)
        return cls(job.strip(), tuple(q.strip() for q in questions))


@dataclass(frozen=True)
class ScreenerConfig:
    base_url: str
    model: str
    api_key: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "ScreenerConfig(base_url=%r, model=%r)" % (self.base_url, self.model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "ScreenerConfig":
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base_url = env["OPENAI_BASE_URL"]
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(base_url=base_url.rstrip("/"), model=env["OPENAI_CHAT_MODEL"], api_key=env.get("OPENAI_API_KEY") or None)


FENCE = re.compile(r"^```(?:json)?\s*|\s*```$")


def read_summary(content: str, answers: List[Tuple[str, str]]) -> Dict[str, Any]:
    """The model's JSON, checked; whatever is missing is left empty rather than invented."""
    try:
        body = json.loads(FENCE.sub("", content.strip()))
    except ValueError:
        body = {"summary": content.strip()}
    if not isinstance(body, dict):
        body = {}
    notes = {}
    for item in body.get("answers") or []:
        if isinstance(item, dict) and isinstance(item.get("question"), str) and isinstance(item.get("notes"), str):
            notes[item["question"].strip()] = item["notes"].strip()
    follow_up = [q.strip() for q in body.get("follow_up") or [] if isinstance(q, str) and q.strip()]
    return {
        "summary": body["summary"].strip() if isinstance(body.get("summary"), str) else "",
        "answers": [{"question": q, "answer": a, "notes": notes.get(q, "")} for q, a in answers],
        "follow_up": follow_up[:5],
    }


class Screener:
    def __init__(self, config: ScreenerConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=90), transport=transport)

    async def summarize(self, plan: Plan, answers: List[Tuple[str, str]]) -> Dict[str, Any]:
        """``answers`` are (question, what the candidate said)."""
        interview = "\n\n".join("Q: %s\nA: %s" % (q, a or "(no answer)") for q, a in answers)
        res = await self._http.post("chat/completions", json={
            "model": self.config.model,
            "messages": [{"role": "system", "content": PROMPT.format(job=plan.job)}, {"role": "user", "content": interview}],
            "temperature": 0.2,
            "max_tokens": 900,
        })
        if res.status_code != 200:
            raise RuntimeError("%d %s" % (res.status_code, res.text[:200]))
        return read_summary(str(res.json()["choices"][0]["message"].get("content") or ""), answers)

    async def close(self) -> None:
        await self._http.aclose()
