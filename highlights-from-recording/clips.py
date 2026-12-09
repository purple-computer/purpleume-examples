"""From recorded tracks to highlight clips.

Each track is a WAV file (16-bit mono, 16 kHz) that starts at the start of
the recording, so their times line up. find_highlights() transcribes every
track with times, numbers the lines in the order they were said, asks a chat
model which lines are the highlights, and cuts a clip around each one from
the mix of all tracks.
"""

from __future__ import annotations

import array
import json
import math
import re
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List

from ai import AI

RATE = 16000  # Hz of the track files
PIECE = 600  # seconds of audio in one transcription request (about 19 MB of WAV)
QUIET = 100  # RMS below which a piece is not sent: nobody spoke in it

PROMPT = (
    "You pick highlights of a recorded call for short clips people will share: a decision, a strong opinion, "
    "a funny or surprising moment, a clear explanation. The transcript lines are numbered. Answer with a JSON "
    'object {"highlights": [{"line": <number>, "title": "<at most 8 words>", "reason": "<one sentence>"}]}, '
    "the most interesting first, at most COUNT items, in the language of the call. Only lines that are in the "
    "transcript."
)


@dataclass(frozen=True)
class Track:
    identity: str
    name: str
    file: str  # in the recording's folder


@dataclass(frozen=True)
class Line:
    start: float  # seconds since the recording started
    end: float
    speaker: str
    text: str


@dataclass(frozen=True)
class Pick:
    line: int  # index into the lines
    title: str
    reason: str


def mmss(seconds: float) -> str:
    s = max(0, int(seconds))
    return "%02d:%02d" % (s // 60, s % 60) if s < 3600 else "%d:%02d:%02d" % (s // 3600, s // 60 % 60, s % 60)


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


def seconds_of(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / w.getframerate()


def read(path: Path, start: float, end: float) -> bytes:
    """16-bit samples of ``path`` between two times; shorter at its end."""
    with wave.open(str(path), "rb") as w:
        first = min(w.getnframes(), max(0, int(start * w.getframerate())))
        w.setpos(first)
        return w.readframes(max(0, int(end * w.getframerate()) - first))


async def transcribe(ai: AI, folder: Path, tracks: List[Track]) -> List[Line]:
    """Every track in pieces of PIECE seconds; quiet pieces are skipped."""
    lines: List[Line] = []
    for track in tracks:
        path = folder / track.file
        total = seconds_of(path)
        at = 0.0
        while at < total:
            pcm = read(path, at, at + PIECE)
            if rms(pcm) >= QUIET:
                for s in await ai.segments(pcm, RATE):
                    lines.append(Line(at + s.start, at + s.end, track.name, s.text))
            at += PIECE
    return sorted(lines, key=lambda l: l.start)


def numbered(lines: List[Line]) -> str:
    return "".join("#%d [%s] %s: %s\n" % (i + 1, mmss(l.start), l.speaker, l.text) for i, l in enumerate(lines))


def parse_picks(answer: str, lines: int, count: int) -> List[Pick]:
    """The model's picks, checked: line numbers that exist, each once, at most ``count``."""
    text = answer.strip()
    if text.startswith("```"):  # a model that wraps JSON in a code block anyway
        text = re.sub(r"^```[a-z]*\s*|\s*```$", "", text)
    try:
        data = json.loads(text)
    except ValueError:
        raise ValueError("the model did not answer with JSON: %s" % answer[:120]) from None
    raw = data.get("highlights") if isinstance(data, dict) else None
    picks: List[Pick] = []
    for item in raw if isinstance(raw, list) else []:
        number = item.get("line") if isinstance(item, dict) else None
        if not isinstance(number, int) or not 1 <= number <= lines or any(p.line == number - 1 for p in picks):
            continue
        title = item.get("title") if isinstance(item.get("title"), str) else ""
        reason = item.get("reason") if isinstance(item.get("reason"), str) else ""
        picks.append(Pick(number - 1, title.strip()[:80] or "Highlight %d" % number, reason.strip()[:300]))
        if len(picks) == count:
            break
    return picks


def mix(folder: Path, tracks: List[Track], start: float, end: float) -> bytes:
    """All tracks between two times, added up (and kept within 16 bits)."""
    out = array.array("h", bytes(int((end - start) * RATE) * 2))
    for track in tracks:
        part = array.array("h", read(folder / track.file, start, end))
        for i in range(min(len(part), len(out))):
            out[i] = max(-32768, min(32767, out[i] + part[i]))
    return out.tobytes()


def slug(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40] or "clip"


async def find_highlights(ai: AI, folder: Path, tracks: List[Track], count: int = 3,
                          before: float = 5.0, after: float = 5.0) -> Dict[str, Any]:
    """Writes transcript.txt, clips/NN-title.wav and highlights.json into ``folder``."""
    lines = await transcribe(ai, folder, tracks)
    (folder / "transcript.txt").write_text(
        "".join("[%s] %s: %s\n" % (mmss(l.start), l.speaker, l.text) for l in lines), encoding="utf-8")
    picks: List[Pick] = []
    if lines:
        answer = await ai.chat(PROMPT.replace("COUNT", str(count)), "Transcript:\n\n" + numbered(lines))
        picks = parse_picks(answer, len(lines), count)
    total = max([seconds_of(folder / t.file) for t in tracks] or [0.0])
    (folder / "clips").mkdir(exist_ok=True)
    clips = []
    for n, pick in enumerate(picks, 1):
        line = lines[pick.line]
        start, end = max(0.0, line.start - before), min(total, line.end + after)
        name = "%02d-%s.wav" % (n, slug(pick.title))
        with wave.open(str(folder / "clips" / name), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(mix(folder, tracks, start, end))
        clips.append({"file": "clips/" + name, "title": pick.title, "reason": pick.reason, "start": round(start, 2),
                      "end": round(end, 2), "speaker": line.speaker, "line": line.text})
    result = {"lines": len(lines), "clips": clips}
    (folder / "highlights.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    return result
