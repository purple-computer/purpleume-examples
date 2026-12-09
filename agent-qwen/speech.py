"""Speech to text with the language of each turn, and text to speech with a
voice per language, over the OpenAI-style HTTP API (/audio/transcriptions and
/audio/speech). A Qwen endpoint usually has no speech models, so this can be
another server: SPEECH_BASE_URL.
"""

from __future__ import annotations

import asyncio
import io
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import av
import httpx

# Whisper-style servers report the language as a name in verbose_json
# ("japanese"), some as a code ("ja"). The agent uses the code.
NAMES = {"english": "en", "japanese": "ja", "chinese": "zh", "mandarin": "zh", "cantonese": "zh"}


def language_code(reported: object) -> Optional[str]:
    if not isinstance(reported, str) or not reported:
        return None
    name = reported.strip().lower()
    return NAMES.get(name) or (name.split("-")[0].split("_")[0] if len(name) <= 7 else None)


def parse_voices(value: str) -> Dict[str, str]:
    """"en=af_heart,ja=jf_alpha,zh=zf_xiaobei" -> {"en": "af_heart", ...}"""
    voices: Dict[str, str] = {}
    for item in value.split(","):
        lang, sep, voice = item.strip().partition("=")
        if not sep or not lang.strip() or not voice.strip():
            raise ValueError("OPENAI_TTS_VOICES is a list like en=af_heart,ja=jf_alpha,zh=zf_xiaobei")
        voices[lang.strip().lower()] = voice.strip()
    return voices


@dataclass(frozen=True)
class SpeechConfig:
    base_url: str
    stt_model: str
    tts_model: str
    voices: Tuple[Tuple[str, str], ...]  # (language, voice); the first is the default
    api_key: Optional[str] = None

    def __repr__(self) -> str:  # keeps the key out of logs
        return "SpeechConfig(base_url=%r, stt_model=%r, tts_model=%r, voices=%r)" % (
            self.base_url, self.stt_model, self.tts_model, self.voices)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "SpeechConfig":
        base_url = env.get("SPEECH_BASE_URL") or env.get("OPENAI_BASE_URL") or ""
        missing = [n for n in ("OPENAI_STT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICES") if not env.get(n)]
        if not base_url:
            missing.insert(0, "SPEECH_BASE_URL")
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        if not base_url.startswith(("https://", "http://")):
            raise ValueError("SPEECH_BASE_URL must start with https:// or http://")
        # Without a SPEECH_BASE_URL of its own, the speech server is the Qwen server with its key.
        key = env.get("SPEECH_API_KEY") if env.get("SPEECH_BASE_URL") else env.get("OPENAI_API_KEY")
        return cls(base_url=base_url.rstrip("/"), stt_model=env["OPENAI_STT_MODEL"], tts_model=env["OPENAI_TTS_MODEL"],
                   voices=tuple(parse_voices(env["OPENAI_TTS_VOICES"]).items()), api_key=key or None)

    def voice(self, language: Optional[str]) -> Tuple[str, str]:
        """(language, voice) for a reply: the voice of that language, or the first one."""
        for lang, voice in self.voices:
            if lang == language:
                return lang, voice
        return self.voices[0]


def to_wav(pcm: bytes, rate: int) -> bytes:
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
    def __init__(self, config: SpeechConfig, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self.config = config
        headers = {"authorization": "Bearer " + config.api_key} if config.api_key else {}
        self._http = httpx.AsyncClient(base_url=config.base_url + "/", headers=headers, timeout=60, transport=transport)

    async def transcribe(self, pcm: bytes, rate: int) -> Tuple[str, Optional[str]]:
        """The text and the language code of one utterance. No language is
        sent: the model detects it, which is what lets customers switch."""
        res = await self._http.post(
            "audio/transcriptions",
            data={"model": self.config.stt_model, "response_format": "verbose_json"},
            files={"file": ("speech.wav", to_wav(pcm, rate), "audio/wav")},
        )
        res.raise_for_status()
        body = res.json()
        return str(body.get("text", "")), language_code(body.get("language"))

    async def speak(self, text: str, voice: str, rate: int) -> bytes:
        res = await self._http.post(
            "audio/speech",
            json={"model": self.config.tts_model, "voice": voice, "input": text, "response_format": "wav"},
        )
        res.raise_for_status()
        return await asyncio.to_thread(decode_audio, res.content, rate)

    async def close(self) -> None:
        await self._http.aclose()
