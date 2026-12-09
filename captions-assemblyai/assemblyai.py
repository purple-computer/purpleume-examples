"""One AssemblyAI Universal Streaming session (WebSocket /v3/ws): send 16-bit
PCM, receive turns.

https://www.assemblyai.com/docs/speech-to-text/universal-streaming
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import AsyncIterator, Dict, List, Optional, Tuple
from urllib.parse import urlencode

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed

RATE = 16000  # Hz of the PCM sent, declared in the URL
STREAMING_URL = "wss://streaming.assemblyai.com/v3/ws"


@dataclass(frozen=True)
class AssemblyAIConfig:
    api_key: str
    speech_model: Optional[str] = None  # e.g. universal-streaming-multilingual; None: the default (English)
    language: Optional[str] = "en"  # the tag of the captions when AssemblyAI does not say
    url: str = STREAMING_URL

    def __repr__(self) -> str:  # keeps the key out of logs
        return "AssemblyAIConfig(speech_model=%r, language=%r, url=%r)" % (self.speech_model, self.language, self.url)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "AssemblyAIConfig":
        key = env.get("ASSEMBLYAI_API_KEY", "")
        if not key:
            raise ValueError("Set ASSEMBLYAI_API_KEY (see .env.example).")
        url = env.get("ASSEMBLYAI_URL") or STREAMING_URL
        if not url.startswith(("wss://", "ws://")):
            raise ValueError("ASSEMBLYAI_URL must start with wss:// or ws://")
        return cls(api_key=key, speech_model=env.get("ASSEMBLYAI_SPEECH_MODEL") or None,
                   language=env.get("CAPTION_LANGUAGE", "en") or None, url=url)

    def session_url(self) -> str:
        query: List[Tuple[str, str]] = [
            ("sample_rate", str(RATE)),
            ("encoding", "pcm_s16le"),
            # Each turn is sent once more at its end, punctuated and capitalised.
            ("format_turns", "true"),
        ]
        if self.speech_model:
            query.append(("speech_model", self.speech_model))
        return self.url + "?" + urlencode(query)


@dataclass(frozen=True)
class Turn:
    order: int  # the same for every message of one turn
    text: str
    final: bool  # the formatted text at the end of the turn
    language: Optional[str] = None


class Session:
    """A session for one speaker. ``turns()`` yields Turn."""

    def __init__(self, ws: ClientConnection) -> None:
        self._ws = ws

    @classmethod
    async def open(cls, config: AssemblyAIConfig) -> "Session":
        ws = await connect(config.session_url(), additional_headers={"authorization": config.api_key},
                           open_timeout=10, close_timeout=5)
        return cls(ws)

    async def send_audio(self, pcm: bytes) -> None:
        await self._ws.send(pcm)

    async def terminate(self) -> None:
        """Asks for the last turn; AssemblyAI sends it, then Termination, and closes."""
        try:
            await self._ws.send(json.dumps({"type": "Terminate"}))
        except ConnectionClosed:
            pass

    async def close(self) -> None:
        await self._ws.close()

    async def turns(self) -> AsyncIterator[Turn]:
        try:
            async for raw in self._ws:
                if isinstance(raw, str):
                    turn = parse_turn(raw)
                    if turn is not None:
                        yield turn
        except ConnectionClosed:
            return


def parse_turn(raw: str) -> Optional[Turn]:
    """A Turn message; None for Begin, Termination and anything else.

    With format_turns, the end of a turn arrives twice: first unformatted
    (end_of_turn true), then formatted (turn_is_formatted true). Only the
    formatted one is final."""
    try:
        m = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(m, dict) or m.get("type") != "Turn":
        return None
    order = m.get("turn_order")
    if not isinstance(order, int):
        return None
    final = bool(m.get("end_of_turn")) and bool(m.get("turn_is_formatted"))
    language = m.get("language_code") if isinstance(m.get("language_code"), str) else None
    return Turn(order, str(m.get("transcript") or "").strip(), final, language)
