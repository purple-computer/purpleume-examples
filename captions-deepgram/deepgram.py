"""One Deepgram live transcription connection (WebSocket /v1/listen): send
16-bit PCM, receive interim and final results.

https://developers.deepgram.com/docs/live-streaming-audio
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import AsyncIterator, Dict, List, Optional, Tuple
from urllib.parse import urlencode

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed

RATE = 16000  # Hz of the PCM sent, declared in the URL
LISTEN_URL = "wss://api.deepgram.com/v1/listen"


@dataclass(frozen=True)
class DeepgramConfig:
    api_key: str
    model: str = "nova-3"
    language: str = "en"  # nova-3 also takes "multi" for several languages
    keyterms: Tuple[str, ...] = field(default_factory=tuple)  # names and words to hear right
    url: str = LISTEN_URL

    def __repr__(self) -> str:  # keeps the key out of logs
        return "DeepgramConfig(model=%r, language=%r, keyterms=%r, url=%r)" % (
            self.model, self.language, self.keyterms, self.url)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "DeepgramConfig":
        key = env.get("DEEPGRAM_API_KEY", "")
        if not key:
            raise ValueError("Set DEEPGRAM_API_KEY (see .env.example).")
        url = env.get("DEEPGRAM_URL") or LISTEN_URL
        if not url.startswith(("wss://", "ws://")):
            raise ValueError("DEEPGRAM_URL must start with wss:// or ws://")
        terms = tuple(t.strip() for t in (env.get("DEEPGRAM_KEYTERMS") or "").split(",") if t.strip())
        return cls(api_key=key, model=env.get("DEEPGRAM_MODEL") or "nova-3",
                   language=env.get("CAPTION_LANGUAGE") or "en", keyterms=terms, url=url)

    def listen_url(self) -> str:
        query: List[Tuple[str, str]] = [
            ("model", self.model),
            ("language", self.language),
            ("encoding", "linear16"),
            ("sample_rate", str(RATE)),
            ("channels", "1"),
            ("interim_results", "true"),  # words while they are spoken
            ("punctuate", "true"),
            ("smart_format", "true"),  # numbers, dates and the like written out
            ("endpointing", "300"),  # ms of silence that end a final result sooner
        ]
        query += [("keyterm", t) for t in self.keyterms]
        return self.url + "?" + urlencode(query)


class Live:
    """A connection for one speaker. ``results()`` yields (text, is_final)."""

    def __init__(self, ws: ClientConnection) -> None:
        self._ws = ws

    @classmethod
    async def open(cls, config: DeepgramConfig) -> "Live":
        ws = await connect(config.listen_url(), additional_headers={"authorization": "Token " + config.api_key},
                           open_timeout=10, close_timeout=5)
        return cls(ws)

    async def send_audio(self, pcm: bytes) -> None:
        await self._ws.send(pcm)

    async def keep_alive(self) -> None:
        """Deepgram closes a connection that gets no audio for about 10 seconds."""
        await self._ws.send(json.dumps({"type": "KeepAlive"}))

    async def finish(self) -> None:
        """Asks for the last results; Deepgram sends them and closes."""
        try:
            await self._ws.send(json.dumps({"type": "CloseStream"}))
        except ConnectionClosed:
            pass

    async def close(self) -> None:
        await self._ws.close()

    async def results(self) -> AsyncIterator[Tuple[str, bool]]:
        try:
            async for raw in self._ws:
                if not isinstance(raw, str):
                    continue
                parsed = parse_result(raw)
                if parsed is not None:
                    yield parsed
        except ConnectionClosed:
            return


def parse_result(raw: str) -> Optional[Tuple[str, bool]]:
    """(transcript, is_final) of a Results message; None for anything else
    (Metadata, SpeechStarted, UtteranceEnd)."""
    try:
        m = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(m, dict) or m.get("type") != "Results":
        return None
    alternatives = (m.get("channel") or {}).get("alternatives") or [{}]
    text = alternatives[0].get("transcript") or ""
    return text.strip(), bool(m.get("is_final"))
