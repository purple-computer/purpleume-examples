"""One Gemini Live API session (WebSocket BidiGenerateContent): audio and
camera frames in, spoken answers and transcriptions out.

https://ai.google.dev/gemini-api/docs/live
"""

from __future__ import annotations

import base64
import io
import json
from dataclasses import dataclass
from typing import Any, AsyncIterator, Dict, Optional

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed

LIVE_URL = ("wss://generativelanguage.googleapis.com/ws/"
            "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent")
IN_RATE = 16000  # Hz of the microphone audio sent to Gemini
OUT_RATE = 24000  # Hz of the audio Gemini answers with
PROMPT = (
    "You see the user's camera and hear the user. Answer questions about what the camera shows, "
    "briefly and in the language the user speaks. If the picture is unclear, ask the user to hold "
    "the object closer or to turn on more light."
)


@dataclass(frozen=True)
class GeminiConfig:
    api_key: str
    model: str
    voice: Optional[str] = None  # a prebuilt voice name; None: the model's default
    prompt: str = PROMPT
    url: str = LIVE_URL

    def __repr__(self) -> str:  # keeps the key out of logs
        return "GeminiConfig(model=%r, voice=%r, url=%r)" % (self.model, self.voice, self.url)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "GeminiConfig":
        missing = [n for n in ("GEMINI_API_KEY", "GEMINI_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        url = env.get("GEMINI_LIVE_URL") or LIVE_URL
        if not url.startswith(("wss://", "ws://")):
            raise ValueError("GEMINI_LIVE_URL must start with wss:// or ws://")
        model = env["GEMINI_MODEL"]
        return cls(api_key=env["GEMINI_API_KEY"], model=model if model.startswith("models/") else "models/" + model,
                   voice=env.get("GEMINI_VOICE") or None, prompt=env.get("AGENT_PROMPT") or PROMPT, url=url)

    def setup(self) -> Dict[str, Any]:
        generation: Dict[str, Any] = {"responseModalities": ["AUDIO"]}
        if self.voice:
            generation["speechConfig"] = {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": self.voice}}}
        return {"setup": {
            "model": self.model,
            "generationConfig": generation,
            "systemInstruction": {"parts": [{"text": self.prompt}]},
            # Text of what was heard and said, for the captions.
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
            # Without it, a session with video ends after about two minutes.
            "contextWindowCompression": {"slidingWindow": {}},
        }}


def jpeg(rgb: bytes, width: int, height: int, longest: int = 768, quality: int = 70) -> bytes:
    """A camera frame as a JPEG no larger than ``longest`` pixels on a side."""
    from PIL import Image

    image = Image.frombytes("RGB", (width, height), rgb)
    image.thumbnail((longest, longest))
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=quality)
    return out.getvalue()


@dataclass
class Event:
    """What one server message says; every field may be empty."""

    audio: bytes = b""  # 16-bit PCM at OUT_RATE
    heard: str = ""  # a piece of the transcription of the user
    said: str = ""  # a piece of the transcription of the answer
    interrupted: bool = False  # the user talked over the answer
    turn_complete: bool = False
    go_away: bool = False  # the server will close the session soon


def parse(raw: Any) -> Event:
    m = json.loads(raw)
    event = Event(go_away="goAway" in m)
    content = m.get("serverContent") or {}
    for part in (content.get("modelTurn") or {}).get("parts") or []:
        data = part.get("inlineData") or {}
        if str(data.get("mimeType", "")).startswith("audio/pcm") and data.get("data"):
            event.audio += base64.b64decode(data["data"])
    event.heard = (content.get("inputTranscription") or {}).get("text") or ""
    event.said = (content.get("outputTranscription") or {}).get("text") or ""
    event.interrupted = bool(content.get("interrupted"))
    event.turn_complete = bool(content.get("turnComplete"))
    return event


class Session:
    def __init__(self, ws: ClientConnection) -> None:
        self._ws = ws

    @classmethod
    async def open(cls, config: GeminiConfig) -> "Session":
        ws = await connect(config.url, additional_headers={"x-goog-api-key": config.api_key},
                           open_timeout=10, close_timeout=5, max_size=16 * 2**20)
        try:
            await ws.send(json.dumps(config.setup()))
            reply = json.loads(await ws.recv(decode=True))  # setupComplete, or the connection closes with the reason
            if "setupComplete" not in reply:
                raise RuntimeError("unexpected first message: %s" % str(reply)[:200])
        except BaseException:
            await ws.close()
            raise
        return cls(ws)

    async def send_audio(self, pcm: bytes) -> None:
        await self._send({"audio": {"data": base64.b64encode(pcm).decode(), "mimeType": "audio/pcm;rate=%d" % IN_RATE}})

    async def send_frame(self, picture: bytes) -> None:
        await self._send({"video": {"data": base64.b64encode(picture).decode(), "mimeType": "image/jpeg"}})

    async def _send(self, realtime: Dict[str, Any]) -> None:
        await self._ws.send(json.dumps({"realtimeInput": realtime}))

    async def events(self) -> AsyncIterator[Event]:
        try:
            async for raw in self._ws:
                yield parse(raw)
        except ConnectionClosed:
            return

    async def close(self) -> None:
        await self._ws.close()

    @property
    def close_reason(self) -> str:
        return self._ws.close_reason or ""
