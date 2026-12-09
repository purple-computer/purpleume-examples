"""The agent's voice: Cartesia over one WebSocket per call.

Each answer is one Cartesia context: its sentences are sent as they are
written, with "continue": true, so the prosody carries across them, and an
empty last input tells Cartesia to finish. Cartesia sends back raw PCM in
chunks and the times of the words, which the agent uses for its captions.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import uuid
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional, Tuple, Union

import websockets

log = logging.getLogger("voice")

RATE = 24000  # Hz: the raw pcm_s16le Cartesia is asked for, the rate of the agent's track
VERSION = "2025-04-16"  # the Cartesia-Version header

# What a context gives back: ("audio", pcm) or ("words", [(word, start in seconds), ...]).
Event = Tuple[str, Union[bytes, List[Tuple[str, float]]]]


@dataclass(frozen=True)
class VoiceConfig:
    api_key: str
    voice_id: str
    model: str = "sonic-2"
    language: str = "en"
    url: str = "wss://api.cartesia.ai/tts/websocket"

    def __repr__(self) -> str:  # keeps the key out of logs
        return "VoiceConfig(voice_id=%r, model=%r, language=%r)" % (self.voice_id, self.model, self.language)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "VoiceConfig":
        missing = [n for n in ("CARTESIA_API_KEY", "CARTESIA_VOICE_ID") if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        url = env.get("CARTESIA_URL") or "wss://api.cartesia.ai/tts/websocket"
        if not url.startswith(("wss://", "ws://")):
            raise ValueError("CARTESIA_URL must start with wss:// or ws://")
        return cls(api_key=env["CARTESIA_API_KEY"], voice_id=env["CARTESIA_VOICE_ID"],
                   model=env.get("CARTESIA_MODEL") or "sonic-2",
                   language=env.get("AGENT_LANGUAGE") or "en", url=url)


class Context:
    """One answer. ``say()`` its sentences, ``end()`` it, read ``events()``."""

    def __init__(self, voice: "Voice") -> None:
        self.voice = voice
        self.id = uuid.uuid4().hex
        self.events_queue: "asyncio.Queue[Optional[Event]]" = asyncio.Queue()
        self.error: Optional[str] = None
        self.finished = False  # done, failed or cancelled

    async def say(self, text: str) -> None:
        await self.voice._send(self.voice.request(self.id, text, more=True))

    async def end(self) -> None:
        """No more text: Cartesia speaks what it still holds and sends done."""
        if not self.finished:
            await self.voice._send(self.voice.request(self.id, "", more=False))

    async def cancel(self) -> None:
        """Stops the generation of this answer; other contexts go on."""
        self.finished = True
        self.voice._contexts.pop(self.id, None)
        try:
            await self.voice._send({"context_id": self.id, "cancel": True})
        except (OSError, websockets.ConnectionClosed):
            pass

    async def events(self) -> AsyncIterator[Event]:
        while True:
            event = await self.events_queue.get()
            if event is None:
                if self.error:
                    raise RuntimeError("Cartesia: " + self.error)
                return
            yield event


class Voice:
    """The WebSocket of one call, opened when it is first needed and opened
    again when Cartesia has closed it, shared by the contexts of the call."""

    def __init__(self, config: VoiceConfig, connect=websockets.connect) -> None:
        """``connect`` is for tests."""
        self.config = config
        self._connect = connect
        self._ws = None
        self._reader: Optional["asyncio.Task[None]"] = None
        self._contexts: Dict[str, Context] = {}
        self._lock = asyncio.Lock()

    def request(self, context_id: str, text: str, more: bool) -> Dict[str, object]:
        return {
            "model_id": self.config.model,
            "transcript": text,
            "voice": {"mode": "id", "id": self.config.voice_id},
            "language": self.config.language,
            "context_id": context_id,
            "output_format": {"container": "raw", "encoding": "pcm_s16le", "sample_rate": RATE},
            "add_timestamps": True,
            "continue": more,
        }

    async def context(self) -> Context:
        await self._open()
        ctx = Context(self)
        self._contexts[ctx.id] = ctx
        return ctx

    async def _open(self) -> None:
        async with self._lock:
            if self._ws is not None and self._reader is not None and not self._reader.done():
                return
            # The key goes in a header, not in the URL, where logs would keep it.
            self._ws = await asyncio.wait_for(self._connect(
                self.config.url,
                additional_headers={"X-API-Key": self.config.api_key, "Cartesia-Version": VERSION},
                max_size=2**22,
            ), 10)
            self._reader = asyncio.create_task(self._read(self._ws))

    async def _send(self, message: Dict[str, object]) -> None:
        if self._ws is None:
            raise RuntimeError("Cartesia: not connected")
        await self._ws.send(json.dumps(message))

    async def _read(self, ws) -> None:
        try:
            async for raw in ws:
                m = json.loads(raw)
                ctx = self._contexts.get(m.get("context_id", ""))
                if ctx is None:
                    continue  # a cancelled answer
                kind = m.get("type")
                if kind == "chunk" and m.get("data"):
                    ctx.events_queue.put_nowait(("audio", base64.b64decode(m["data"])))
                elif kind == "timestamps":
                    times = m.get("word_timestamps") or {}
                    ctx.events_queue.put_nowait(("words", list(zip(times.get("words", []), times.get("start", [])))))
                elif kind == "error":
                    ctx.error = str(m.get("error") or m.get("title") or m)[:200]
                    self._finish(ctx)
                elif kind == "done" or m.get("done"):
                    self._finish(ctx)
        except websockets.ConnectionClosed as e:
            log.info("Cartesia closed the connection: %s", e)
        finally:
            for ctx in list(self._contexts.values()):
                ctx.error = ctx.error or "the connection was closed"
                self._finish(ctx)

    def _finish(self, ctx: Context) -> None:
        ctx.finished = True
        self._contexts.pop(ctx.id, None)
        ctx.events_queue.put_nowait(None)

    async def close(self) -> None:
        if self._ws is not None:
            await self._ws.close()
        if self._reader is not None:
            await asyncio.gather(self._reader, return_exceptions=True)
