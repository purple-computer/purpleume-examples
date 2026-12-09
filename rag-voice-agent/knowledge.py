"""The documents the agent answers from, and the model that answers.

Knowledge.load reads the Markdown and text files of DOCS_DIR, cuts them into
passages under their headings, and embeds every passage with the OpenAI-style
/embeddings. Knowledge.search embeds a question and returns the closest
passages (cosine similarity, in memory). Answerer.answer sends the question
with those passages to /chat/completions. Only httpx (which purpleume[rtc]
installs) is used: no vector database, no provider SDK.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import httpx

PROMPT = (
    "You are the voice assistant of Harbor Bikes, a bicycle rental shop. Answer the caller's question from the "
    "passages of the shop's documents below, in the language of the caller, in one to three short sentences. If the "
    "passages do not contain the answer, say that you do not know and offer to pass the question to the staff. "
    "What you write is spoken: no lists, no markup, no emoji, and do not read out file names."
)

PASSAGE_CHARS = 800  # a passage is cut at a paragraph before it grows longer
BATCH = 64  # passages in one /embeddings request


@dataclass(frozen=True)
class RAGConfig:
    base_url: str
    chat_model: str
    embedding_model: str
    api_key: Optional[str] = None
    docs_dir: str = "docs"
    top_k: int = 3
    min_score: float = 0.3
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "RAGConfig(base_url=%r, chat_model=%r, embedding_model=%r, docs_dir=%r)" % (
            self.base_url, self.chat_model, self.embedding_model, self.docs_dir)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "RAGConfig":
        """Raises ValueError with what is missing or wrong."""
        missing = [n for n in ("OPENAI_BASE_URL", "OPENAI_CHAT_MODEL", "OPENAI_EMBEDDING_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        if not env["OPENAI_BASE_URL"].startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        try:
            top_k = int(env.get("RAG_TOP_K") or 3)
            min_score = float(env.get("RAG_MIN_SCORE") or 0.3)
        except ValueError:
            raise ValueError("RAG_TOP_K must be a whole number and RAG_MIN_SCORE a number") from None
        if not 1 <= top_k <= 10 or not -1.0 <= min_score <= 1.0:
            raise ValueError("RAG_TOP_K must be 1 to 10 and RAG_MIN_SCORE -1 to 1")
        return cls(base_url=env["OPENAI_BASE_URL"].rstrip("/"), chat_model=env["OPENAI_CHAT_MODEL"],
                   embedding_model=env["OPENAI_EMBEDDING_MODEL"], api_key=env.get("OPENAI_API_KEY") or None,
                   docs_dir=env.get("DOCS_DIR") or "docs", top_k=top_k, min_score=min_score,
                   prompt=env.get("AGENT_PROMPT") or PROMPT)


@dataclass(frozen=True)
class Passage:
    source: str  # the file, relative to DOCS_DIR
    heading: str  # the heading the passage is under ("" before the first)
    text: str


def split_document(source: str, text: str) -> List[Passage]:
    """Passages of a Markdown or text file: each heading starts a new one, and
    a long section is cut between paragraphs."""
    passages: List[Passage] = []
    heading, paragraphs = "", []

    def flush() -> None:
        size, part = 0, []
        for p in paragraphs:
            if part and size + len(p) > PASSAGE_CHARS:
                passages.append(Passage(source, heading, "\n\n".join(part)))
                size, part = 0, []
            part.append(p)
            size += len(p)
        if part:
            passages.append(Passage(source, heading, "\n\n".join(part)))

    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n")):
        block = block.strip()
        if not block:
            continue
        match = re.match(r"^#{1,6}\s+(.+?)\s*(?:\n|$)", block)
        if match:
            flush()
            heading, paragraphs = match.group(1).strip(), []
            block = block[match.end():].strip()
            if not block:
                continue
        paragraphs.append(block)
    flush()
    return passages


def read_documents(docs_dir: str) -> List[Passage]:
    root = Path(docs_dir)
    files = sorted(p for p in root.rglob("*") if p.suffix.lower() in (".md", ".txt") and p.is_file())
    if not files:
        raise ValueError("No .md or .txt files in %s (DOCS_DIR)" % root)
    passages: List[Passage] = []
    for path in files:
        passages.extend(split_document(path.relative_to(root).as_posix(), path.read_text(encoding="utf-8")))
    return passages


def normalise(vector: Sequence[float]) -> List[float]:
    length = math.sqrt(sum(x * x for x in vector)) or 1.0
    return [x / length for x in vector]


class OpenAIStyle:
    """/embeddings and /chat/completions of one server."""

    def __init__(self, config: RAGConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=60), transport=transport)

    async def embed(self, texts: Sequence[str]) -> List[List[float]]:
        vectors: List[List[float]] = []
        for i in range(0, len(texts), BATCH):
            res = await self._http.post("embeddings", json={"model": self.config.embedding_model,
                                                            "input": list(texts[i : i + BATCH])})
            res.raise_for_status()
            data = sorted(res.json()["data"], key=lambda d: d["index"])
            vectors.extend(normalise(d["embedding"]) for d in data)
        return vectors

    async def chat(self, messages: List[Dict[str, str]]) -> str:
        res = await self._http.post("chat/completions", json={"model": self.config.chat_model, "messages": messages})
        res.raise_for_status()
        return str(res.json()["choices"][0]["message"]["content"] or "")

    async def close(self) -> None:
        await self._http.aclose()


class Knowledge:
    """The passages and their vectors, in memory. Built once, shared by every call."""

    def __init__(self, passages: List[Passage], vectors: List[List[float]]) -> None:
        self.passages, self.vectors = passages, vectors

    @classmethod
    async def load(cls, config: RAGConfig, api: OpenAIStyle) -> "Knowledge":
        passages = read_documents(config.docs_dir)
        # The heading goes into what is embedded: "Deposits" alone says a lot.
        vectors = await api.embed(["%s\n%s" % (p.heading, p.text) if p.heading else p.text for p in passages])
        return cls(passages, vectors)

    def closest(self, question: Sequence[float], top_k: int, min_score: float) -> List[Tuple[float, Passage]]:
        scored = [(sum(a * b for a, b in zip(question, v)), p) for v, p in zip(self.vectors, self.passages)]
        scored.sort(key=lambda s: s[0], reverse=True)
        return [(score, p) for score, p in scored[:top_k] if score >= min_score]


class Answerer:
    """One question: find the passages, then ask the model with them."""

    def __init__(self, config: RAGConfig, knowledge: Knowledge, api: OpenAIStyle) -> None:
        self.config, self.knowledge, self.api = config, knowledge, api

    async def answer(self, question: str, history: List[Dict[str, str]]) -> Tuple[str, List[Passage]]:
        vector = (await self.api.embed([question]))[0]
        found = [p for _, p in self.knowledge.closest(vector, self.config.top_k, self.config.min_score)]
        passages = "\n\n".join("[%s, %s]\n%s" % (p.source, p.heading or "-", p.text) for p in found) or "(none found)"
        system = self.config.prompt + "\n\nPassages:\n\n" + passages
        answer = await self.api.chat([{"role": "system", "content": system}] + history + [{"role": "user", "content": question}])
        return answer, found
