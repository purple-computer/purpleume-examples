"""Speech to text on this machine with faster-whisper, and the cutting of a
speaker's sound into phrases.

The model is loaded once per process, on the first phrase, and shared by
every room: one phrase is transcribed at a time, so a busy machine skips
partial lines instead of falling behind.
"""

from __future__ import annotations

import array
import asyncio
import logging
import math
import threading
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

log = logging.getLogger("whisper")

RATE = 16000  # Hz: what Whisper takes, 16-bit mono PCM


@dataclass(frozen=True)
class WhisperConfig:
    model: str = "base"  # tiny, base, small, medium, large-v3, or a folder with a converted model
    device: str = "auto"  # cpu, cuda or auto
    compute_type: str = "default"  # int8 on CPU, float16 on a GPU; default picks one
    language: Optional[str] = None  # None: detected for each phrase
    models_dir: Optional[str] = None  # where downloaded models are kept

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "WhisperConfig":
        device = env.get("WHISPER_DEVICE") or "auto"
        if device not in ("auto", "cpu", "cuda"):
            raise ValueError("WHISPER_DEVICE must be auto, cpu or cuda")
        return cls(model=env.get("WHISPER_MODEL") or "base", device=device,
                   compute_type=env.get("WHISPER_COMPUTE_TYPE") or "default",
                   language=(env.get("CAPTION_LANGUAGE") or "").strip().lower() or None,
                   models_dir=env.get("WHISPER_MODELS_DIR") or None)


class Whisper:
    """``transcribe(pcm)`` returns the text and the language of one phrase."""

    def __init__(self, config: WhisperConfig) -> None:
        self.config = config
        self._model: Any = None
        self._lock = threading.Lock()  # one phrase at a time on the model

    @property
    def busy(self) -> bool:
        return self._lock.locked()

    def _load(self) -> Any:
        if self._model is None:
            from faster_whisper import WhisperModel  # imported here: the tests do without it

            log.info("loading the %s model (%s, %s)", self.config.model, self.config.device, self.config.compute_type)
            self._model = WhisperModel(self.config.model, device=self.config.device,
                                       compute_type=self.config.compute_type, download_root=self.config.models_dir)
        return self._model

    def _run(self, pcm: bytes) -> Tuple[str, Optional[str]]:
        import numpy as np

        with self._lock:
            model = self._load()
            audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
            segments, info = model.transcribe(
                audio, language=self.config.language, beam_size=1,
                # Each phrase on its own: no text carried over from the last one,
                # which is where Whisper repeats itself.
                condition_on_previous_text=False, vad_filter=False,
            )
            text = "".join(s.text for s in segments).strip()
            return text, info.language

    async def transcribe(self, pcm: bytes) -> Tuple[str, Optional[str]]:
        return await asyncio.to_thread(self._run, pcm)


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Phrases:
    """Cuts one speaker's 16-bit mono PCM into phrases by loudness. Feed it
    chunks of about 20 ms. It returns ``("partial", sound so far)`` about
    every PARTIAL_EVERY seconds while somebody speaks, ``("final", sound)``
    when they pause, and None otherwise."""

    START = 3  # loud chunks in a row that begin a phrase
    END = 0.6  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 12.0  # seconds; a longer phrase is cut here
    PARTIAL_EVERY = 1.0  # seconds between partial lines

    def __init__(self, level: int, rate: int = RATE) -> None:
        self.rate, self.level = rate, level
        self._sound = bytearray()
        self._talking = False
        self._loud = 0
        self._quiet = 0.0
        self._spoken = 0.0
        self._since_partial = 0.0

    @property
    def talking(self) -> bool:
        return self._talking

    def feed(self, pcm: bytes) -> Optional[Tuple[str, bytes]]:
        seconds = len(pcm) / 2 / self.rate
        loud = rms(pcm) >= self.level
        self._sound += pcm
        if not self._talking:
            self._loud = self._loud + 1 if loud else 0
            del self._sound[: max(0, len(self._sound) - int(self.BEFORE * self.rate) * 2)]
            if self._loud >= self.START:
                self._talking, self._quiet, self._spoken, self._since_partial = True, 0.0, self._loud * seconds, 0.0
            return None
        self._quiet = 0.0 if loud else self._quiet + seconds
        self._spoken += seconds if loud else 0.0
        self._since_partial += seconds
        if self._quiet < self.END and len(self._sound) < self.LONGEST * self.rate * 2:
            if self._since_partial >= self.PARTIAL_EVERY:
                self._since_partial = 0.0
                return ("partial", bytes(self._sound))
            return None
        self._talking, self._loud = False, 0
        sound, spoken = bytes(self._sound), self._spoken
        self._sound.clear()
        if spoken < self.SHORTEST:
            return ("final", b"")
        return ("final", sound)

