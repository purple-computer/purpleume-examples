"""One session of the OpenAI Realtime API over a WebSocket.

The session hears 16-bit mono PCM at 24 kHz, decides by itself when the
caller has finished a turn (server_vad), and answers with audio of the same
format. Only websockets (which purpleume[rtc] installs) is used: no OpenAI SDK.
"""

from __future__ import annotations

import base64
import json
from dataclasses import dataclass
from typing import Any, AsyncIterator, Dict, Optional
from urllib.parse import quote

from websockets.asyncio.client import ClientConnection, connect

RATE = 24000  # Hz: the Realtime API's PCM in both directions

PROMPT = (
    "You are a friendly voice assistant in a call. Answer in the language of the caller, in one to three "
    "short sentences."
)


@dataclass(frozen=True)
class RealtimeConfig:
    url: str
    api_key: str
    voice: str
    transcribe_model: Optional[str] = None  # captions of the caller; None: no captions of the caller
    prompt: str = PROMPT

    def __repr__(self) -> str:  # keeps the key out of logs
        return "RealtimeConfig(url=%r, voice=%r, transcribe_model=%r)" % (self.url, self.voice, self.transcribe_model)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "RealtimeConfig":
        """Raises ValueError with what is missing or wrong."""
        missing = [n for n in ("OPENAI_API_KEY", "OPENAI_REALTIME_MODEL") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        base = (env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
        if base.startswith("https://"):
            base = "wss://" + base[len("https://"):]
        elif base.startswith("http://"):
            base = "ws://" + base[len("http://"):]
        else:
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        return cls(
            url=base + "/realtime?model=" + quote(env["OPENAI_REALTIME_MODEL"], safe=""),
            api_key=env["OPENAI_API_KEY"],
            voice=env.get("OPENAI_REALTIME_VOICE") or "marin",
            transcribe_model=env.get("OPENAI_TRANSCRIBE_MODEL") or None,
            prompt=env.get("AGENT_PROMPT") or PROMPT,
        )

    def session(self) -> Dict[str, Any]:
        """The session.update that sets the voice, the instructions and the formats."""
        audio_in: Dict[str, Any] = {
            "format": {"type": "audio/pcm", "rate": RATE},
            # The server finds the end of each turn, answers, and cancels its
            # answer by itself when the caller talks over it.
            "turn_detection": {"type": "server_vad", "create_response": True, "interrupt_response": True},
        }
        if self.transcribe_model:
            audio_in["transcription"] = {"model": self.transcribe_model}
        return {
            "type": "session.update",
            "session": {
                "type": "realtime",
                "instructions": self.prompt,
                "output_modalities": ["audio"],
                "audio": {"input": audio_in, "output": {"format": {"type": "audio/pcm", "rate": RATE}, "voice": self.voice}},
            },
        }


class Realtime:
    """``async with Realtime(config) as session``: opens the WebSocket and
    configures the session."""

    def __init__(self, config: RealtimeConfig) -> None:
        self.config = config
        self._ws: Optional[ClientConnection] = None

    async def __aenter__(self) -> "Realtime":
        self._ws = await connect(
            self.config.url,
            additional_headers={"Authorization": "Bearer " + self.config.api_key},
            open_timeout=15,
            max_size=None,  # audio deltas can be large
        )
        await self.send(self.config.session())
        return self

    async def __aexit__(self, *_exc: object) -> None:
        if self._ws is not None:
            await self._ws.close()

    async def send(self, event: Dict[str, Any]) -> None:
        assert self._ws is not None, "use async with"
        await self._ws.send(json.dumps(event))

    async def append(self, pcm: bytes) -> None:
        """Adds what the caller said to the input buffer."""
        await self.send({"type": "input_audio_buffer.append", "audio": base64.b64encode(pcm).decode()})

    async def truncate(self, item_id: str, heard_ms: int) -> None:
        """Tells the model how much of its answer the caller heard before
        talking over it, so the conversation holds only that part."""
        await self.send({"type": "conversation.item.truncate", "item_id": item_id, "content_index": 0,
                         "audio_end_ms": max(0, heard_ms)})

    async def events(self) -> AsyncIterator[Dict[str, Any]]:
        """The server's events, until the WebSocket closes."""
        assert self._ws is not None, "use async with"
        async for raw in self._ws:
            event = json.loads(raw)
            if isinstance(event, dict):
                yield event
