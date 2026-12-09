"""Speech to text and text to speech over the OpenAI-style HTTP API that many
providers and local servers offer, for SURVEY_MODE=voice. Only httpx (which
purpleume[rtc] installs) and PyAV (which aiortc installs) are used.
"""

from __future__ import annotations

import array
import asyncio
import io
import math
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional, Union

import av
import httpx

REQUIRED = ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE")


@dataclass(frozen=True)
class SpeechConfig:
    base_url: str
    stt_model: str
    tts_model: str
    tts_voice: str
    api_key: Optional[str] = None
    chat_model: Optional[str] = None  # optional: reads replies the rules cannot
    language: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "SpeechConfig(base_url=%r, stt_model=%r, tts_model=%r, chat_model=%r)" % (self.base_url, self.stt_model, self.tts_model, self.chat_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "SpeechConfig":
        missing = [n for n in REQUIRED if not env.get(n)]
        if missing:
            raise ValueError("SURVEY_MODE=voice needs " + ", ".join(missing) + " (see .env.example).")
        if not env["OPENAI_BASE_URL"].startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(
            env["OPENAI_BASE_URL"].rstrip("/"), env["OPENAI_STT_MODEL"], env["OPENAI_TTS_MODEL"], env["OPENAI_TTS_VOICE"],
            env.get("OPENAI_API_KEY") or None, env.get("OPENAI_CHAT_MODEL") or None, env.get("SURVEY_LANGUAGE") or None,
        )


def to_wav(pcm: bytes, rate: int) -> bytes:
    """16-bit mono PCM as a WAV file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def decode_audio(data: bytes, rate: int) -> bytes:
    """Any audio file that FFmpeg reads as 16-bit mono PCM at ``rate``."""
    out: List[bytes] = []
    resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
    with av.open(io.BytesIO(data), "r") as container:
        for frame in container.decode(audio=0):
            out.extend(bytes(f.planes[0])[: f.samples * 2] for f in resampler.resample(frame))
    out.extend(bytes(f.planes[0])[: f.samples * 2] for f in resampler.resample(None))
    return b"".join(out)


class Speech:
    """Two requests: /audio/transcriptions and /audio/speech. What the
    respondent says goes to OPENAI_BASE_URL."""

    def __init__(self, config: SpeechConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers, timeout=60, transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post("audio/transcriptions", data=data, files={"file": ("answer.wav", to_wav(pcm, rate), "audio/wav")})
        res.raise_for_status()
        return str(res.json().get("text", ""))

    async def speak(self, text: str, rate: int) -> bytes:
        res = await self._http.post(
            "audio/speech",
            json={"model": self.config.tts_model, "voice": self.config.tts_voice, "input": text, "response_format": "wav"},
        )
        res.raise_for_status()
        # Decoding takes a moment; the event loop must keep sending audio every 20 ms.
        return await asyncio.to_thread(decode_audio, res.content, rate)

    async def close(self) -> None:
        await self._http.aclose()


def rms(pcm: bytes) -> float:
    samples = array.array("h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Utterances:
    """Cuts 16-bit mono PCM into utterances by loudness (the detector of the
    python-voice-agent example). Feed it chunks of about 20 ms; it returns the
    sound of an utterance when the speaker has stopped, and None otherwise."""

    START = 3  # loud chunks in a row that begin an utterance
    END = 0.8  # seconds of quiet that end it
    BEFORE = 0.3  # seconds kept from before it began
    SHORTEST = 0.3  # seconds of speech; anything shorter is dropped
    LONGEST = 20.0  # seconds; a longer utterance is cut here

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

    def reset(self) -> None:
        self._sound.clear()
        self._talking, self._loud = False, 0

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
        return sound
