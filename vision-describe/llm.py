"""The question, the answer and the voice, over the OpenAI-style HTTP API:
/audio/transcriptions, /chat/completions with a picture, and /audio/speech.
OpenAI itself, or any server with the same API and a vision model.

Only httpx (which purpleume[rtc] installs) and PyAV (which aiortc installs)
are used: no provider SDK.
"""

from __future__ import annotations

import base64
import fractions
import io
import wave
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional

import av
import httpx

PROMPT = (
    "You describe a camera picture for a blind or low-vision person who is holding the camera. "
    "Answer their question in two or three short sentences, the most important fact first. "
    "Read text exactly when asked. If something is not visible or too small to read, say so and "
    "suggest how to point the camera; never guess. For medicine, money or safety, add that a person "
    "should confirm. What you write is spoken: no lists, no markup."
)

SPEECH_RATE = 24000  # Hz: response_format "pcm" of /audio/speech is 16-bit mono PCM at 24 kHz


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    stt_model: str = "gpt-4o-mini-transcribe"
    vision_model: str = "gpt-4o-mini"
    tts_model: str = "gpt-4o-mini-tts"
    tts_voice: str = "alloy"
    api_key: Optional[str] = None
    language: Optional[str] = None  # of the questions, for example "en" or "ja"
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "LLMConfig(base_url=%r, stt_model=%r, vision_model=%r, tts_model=%r)" % (
            self.base_url, self.stt_model, self.vision_model, self.tts_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "LLMConfig":
        base_url = env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        if not env.get("OPENAI_API_KEY") and not env.get("OPENAI_BASE_URL"):
            raise ValueError("Set OPENAI_API_KEY (see .env.example).")
        return cls(
            base_url=base_url.rstrip("/"),
            stt_model=env.get("OPENAI_STT_MODEL") or "gpt-4o-mini-transcribe",
            vision_model=env.get("OPENAI_VISION_MODEL") or "gpt-4o-mini",
            tts_model=env.get("OPENAI_TTS_MODEL") or "gpt-4o-mini-tts",
            tts_voice=env.get("OPENAI_TTS_VOICE") or "alloy",
            api_key=env.get("OPENAI_API_KEY") or None,
            language=env.get("DESCRIBE_LANGUAGE") or None,
            prompt=env.get("DESCRIBE_PROMPT") or PROMPT,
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


def to_jpeg(i420: bytes, width: int, height: int, longest: int = 1024) -> bytes:
    """A picture in planar YUV 4:2:0 (VideoFrame.to_i420()) as a JPEG whose
    longer side is at most ``longest`` pixels: enough to read labels, small
    enough to send."""
    frame = av.VideoFrame(width, height, "yuv420p")
    cw, ch = (width + 1) // 2, (height + 1) // 2
    at = 0
    for plane, (w, h) in zip(frame.planes, ((width, height), (cw, ch), (cw, ch))):
        data = i420[at : at + w * h]
        at += w * h
        if plane.line_size != w:  # rows in memory can be longer than the picture
            data = b"".join(data[r * w : (r + 1) * w] + bytes(plane.line_size - w) for r in range(h))
        plane.update(data)
    scale = min(1.0, longest / max(width, height))
    w, h = max(2, int(width * scale) // 2 * 2), max(2, int(height * scale) // 2 * 2)
    encoder = av.CodecContext.create("mjpeg", "w")
    encoder.width, encoder.height, encoder.pix_fmt = w, h, "yuvj420p"
    encoder.time_base = fractions.Fraction(1, 25)
    packets = encoder.encode(frame.reformat(width=w, height=h, format="yuvj420p")) + encoder.encode(None)
    return b"".join(bytes(p) for p in packets)


class LLM:
    def __init__(self, config: LLMConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        """``transport`` is for tests."""
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers,
                                       timeout=httpx.Timeout(10, read=60), transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> str:
        data = {"model": self.config.stt_model}
        if self.config.language:
            data["language"] = self.config.language
        res = await self._http.post("audio/transcriptions", data=data,
                                    files={"file": ("question.wav", to_wav(pcm, rate), "audio/wav")})
        res.raise_for_status()
        return str(res.json().get("text", "")).strip()

    def request(self, question: str, jpeg: bytes, size: str, history: List[Dict[str, str]]) -> Dict[str, object]:
        """The picture goes with the latest question; earlier questions and
        answers about the same picture go before it, as text."""
        picture = "data:image/jpeg;base64," + base64.b64encode(jpeg).decode()
        return {
            "model": self.config.vision_model,
            "messages": [{"role": "system", "content": self.config.prompt}] + history + [{"role": "user", "content": [
                {"type": "text", "text": "%s\n(The camera picture is %s pixels.)" % (question, size)},
                {"type": "image_url", "image_url": {"url": picture, "detail": "high"}},
            ]}],
            "max_tokens": 200,
        }

    async def describe(self, question: str, jpeg: bytes, size: str, history: List[Dict[str, str]]) -> str:
        res = await self._http.post("chat/completions", json=self.request(question, jpeg, size, history))
        if res.status_code != 200:
            raise RuntimeError("vision: %d %s" % (res.status_code, res.text[:200]))
        return str(res.json()["choices"][0]["message"]["content"] or "").strip()

    async def speak(self, text: str) -> AsyncIterator[bytes]:
        """The answer as 16-bit mono PCM at SPEECH_RATE, piece by piece."""
        body = {"model": self.config.tts_model, "voice": self.config.tts_voice, "input": text, "response_format": "pcm"}
        async with self._http.stream("POST", "audio/speech", json=body) as res:
            if res.status_code != 200:
                raise RuntimeError("speech: %d %s" % (res.status_code, (await res.aread())[:200].decode("utf-8", "replace")))
            held = b""
            async for chunk in res.aiter_bytes():
                data = held + chunk
                cut = len(data) - len(data) % 2  # a sample can be split across two pieces
                held = data[cut:]
                if cut:
                    yield data[:cut]

    async def close(self) -> None:
        await self._http.aclose()
