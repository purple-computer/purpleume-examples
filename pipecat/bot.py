"""A Pipecat voice pipeline whose transport is a purpleUMe room.

    python bot.py [room]

The pipeline is speech to text, an LLM and text to speech over the
OpenAI-style HTTP API (Pipecat's OpenAI services, so OPENAI_BASE_URL can be
any compatible server). transport.py carries the audio in and out of the
room. server.py starts one bot for every call of its page; run this file on
its own to send the bot into a room of your own application.
"""

from __future__ import annotations

import array
import asyncio
import logging
import math
import os
import sys
from dataclasses import dataclass
from typing import Awaitable, Dict, List, Optional

from loguru import logger
from pipecat.audio.vad.vad_analyzer import VADAnalyzer, VADParams
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair, LLMUserAggregatorParams
from pipecat.services.openai.llm import OpenAILLMService
from pipecat.services.openai.stt import OpenAISTTService
from pipecat.services.openai.tts import OpenAITTSService
from pipecat.transcriptions.language import Language
from pipecat.transports.base_transport import TransportParams
from pipecat.turns.user_stop.speech_timeout_user_turn_stop_strategy import SpeechTimeoutUserTurnStopStrategy
from pipecat.turns.user_turn_strategies import UserTurnStrategies
from pipecat.workers.runner import WorkerRunner
from purpleume import AccessToken, Grants, ValidationError, rtc

from transport import PurpleumeTransport

log = logging.getLogger("bot")

IN_RATE = 16000  # Hz: what the pipeline hears (speech to text)
OUT_RATE = 24000  # Hz: what it speaks (OpenAI-style text to speech returns 24 kHz PCM)
IDENTITY = "agent"
LEAVE_AFTER = 30.0  # seconds alone in the room before the bot leaves

PROMPT = (
    "You are a friendly voice assistant in a call. Answer in the language of the user, in one to three "
    "short sentences. What you write is spoken: no lists, no markup, no emoji."
)


@dataclass(frozen=True)
class Config:
    api_secret: str
    base_url: str
    api_key: Optional[str]
    stt_model: str
    chat_model: str
    tts_model: str
    tts_voice: str
    language: str = "en"
    prompt: str = PROMPT
    vad: str = "silero"  # or "level": loudness only, needs no model
    level: int = 500

    def __repr__(self) -> str:  # keeps the secrets out of logs
        return "Config(base_url=%r, stt_model=%r, chat_model=%r, tts_model=%r, tts_voice=%r, vad=%r)" % (
            self.base_url, self.stt_model, self.chat_model, self.tts_model, self.tts_voice, self.vad)

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "Config":
        """Raises ValueError with what is missing or wrong."""
        secret = env.get("PURPLEUME_API_SECRET", "")
        if not secret:
            raise ValueError("Set PURPLEUME_API_SECRET (see .env.example).")
        try:
            AccessToken(secret)
        except ValidationError:
            raise ValueError("PURPLEUME_API_SECRET is not a complete API key secret (pum_sk_...).") from None
        names = ("OPENAI_BASE_URL", "OPENAI_STT_MODEL", "OPENAI_CHAT_MODEL", "OPENAI_TTS_MODEL", "OPENAI_TTS_VOICE")
        missing = [n for n in names if not env.get(n)]
        if missing:
            raise ValueError("Set " + ", ".join(missing) + " (see .env.example).")
        if not env["OPENAI_BASE_URL"].startswith(("https://", "http://")):
            raise ValueError("OPENAI_BASE_URL must start with https:// or http://")
        language = env.get("AGENT_LANGUAGE") or "en"
        try:
            Language(language)
        except ValueError:
            raise ValueError("AGENT_LANGUAGE %r is not a language code Pipecat knows (en, ja, ...)" % language) from None
        vad = env.get("AGENT_VAD") or "silero"
        if vad not in ("silero", "level"):
            raise ValueError("AGENT_VAD must be silero or level")
        try:
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, base_url=env["OPENAI_BASE_URL"].rstrip("/"),
                   api_key=env.get("OPENAI_API_KEY") or None, stt_model=env["OPENAI_STT_MODEL"],
                   chat_model=env["OPENAI_CHAT_MODEL"], tts_model=env["OPENAI_TTS_MODEL"],
                   tts_voice=env["OPENAI_TTS_VOICE"], language=language, prompt=env.get("AGENT_PROMPT") or PROMPT,
                   vad=vad, level=level)


class LevelVADAnalyzer(VADAnalyzer):
    """Speech is whatever is louder than ``level`` (RMS of 16-bit samples).
    For tests and for rooms without background noise; Silero is the default."""

    def __init__(self, level: int, **kwargs: object) -> None:
        super().__init__(**kwargs)
        self.level = level

    def num_frames_required(self) -> int:
        return int(self.sample_rate * 0.02)  # 20 ms

    def voice_confidence(self, buffer: bytes) -> float:
        samples = array.array("h", buffer)
        loud = samples and math.sqrt(sum(s * s for s in samples) / len(samples)) >= self.level
        return 1.0 if loud else 0.0


def vad_analyzer(config: Config) -> VADAnalyzer:
    if config.vad == "level":
        return LevelVADAnalyzer(config.level, params=VADParams(min_volume=0.0))
    from pipecat.audio.vad.silero import SileroVADAnalyzer  # loads an ONNX model

    return SileroVADAnalyzer()


def build(config: Config, transport: PurpleumeTransport) -> PipelineWorker:
    """The pipeline, and the room messages that tell the page what happens."""
    key = config.api_key or "none"  # the OpenAI client wants a key, also for a server that needs none
    stt = OpenAISTTService(api_key=key, base_url=config.base_url,
                           settings=OpenAISTTService.Settings(model=config.stt_model, language=Language(config.language)))
    llm = OpenAILLMService(api_key=key, base_url=config.base_url, settings=OpenAILLMService.Settings(
        model=config.chat_model, system_instruction=config.prompt))
    # The HTTP /audio/speech of any OpenAI-style server. Pipecat 1.18 marks it
    # deprecated in favour of OpenAIRealtimeTTSService, which needs OpenAI's Realtime API.
    tts = OpenAITTSService(api_key=key, base_url=config.base_url, sample_rate=OUT_RATE,
                           settings=OpenAITTSService.Settings(model=config.tts_model, voice=config.tts_voice))
    context = LLMContext()
    aggregators = LLMContextAggregatorPair(context, user_params=LLMUserAggregatorParams(
        vad_analyzer=vad_analyzer(config),
        user_turn_strategies=UserTurnStrategies(stop=[SpeechTimeoutUserTurnStopStrategy()]),
    ))
    pipeline = Pipeline([
        transport.input(), stt, aggregators.user(), llm, tts, transport.output(), aggregators.assistant(),
    ])
    # No idle timeout: the bot leaves when it is alone in the room (run()).
    worker = PipelineWorker(pipeline, params=PipelineParams(audio_in_sample_rate=IN_RATE, audio_out_sample_rate=OUT_RATE),
                            idle_timeout_secs=None)
    messages = RoomMessages(transport)

    @aggregators.user().event_handler("on_user_turn_started")
    async def _started(_aggregator: object, _strategy: object) -> None:
        await messages.state("listening")

    @aggregators.user().event_handler("on_user_turn_stopped")
    async def _heard(_aggregator: object, _strategy: object, message: object) -> None:
        await messages.transcript(getattr(message, "content", None), transport.caller)
        await messages.state("thinking")

    @aggregators.assistant().event_handler("on_assistant_turn_started")
    async def _speaking(_aggregator: object) -> None:
        await messages.state("speaking")

    @aggregators.assistant().event_handler("on_assistant_turn_stopped")
    async def _said(_aggregator: object, message: object) -> None:
        await messages.transcript(getattr(message, "content", None), None)
        await messages.state("listening")

    return worker


class RoomMessages:
    """Captions and agent state, in the forms the SDK documents (topics
    transcript and agent.state)."""

    def __init__(self, transport: PurpleumeTransport) -> None:
        self.room = transport.room
        self._segments = 0

    async def state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    async def transcript(self, text: object, speaker: Optional[str]) -> None:
        if isinstance(text, str) and text.strip():
            self._segments += 1
            await self._send(rtc.send_transcript(self.room, text.strip()[:1000], segment=str(self._segments),
                                                 final=True, speaker=speaker))

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Assistant",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only room: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config) -> None:
    """Joins the room, runs the pipeline and returns when the bot has been
    alone in the room for LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    transport: Optional[PurpleumeTransport] = None
    early: List[rtc.RemoteAudioTrack] = []

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack):
            if event.publication.source == "microphone":
                (transport.offer if transport is not None else early.append)(event.track)
        elif isinstance(event, rtc.Disconnected):
            why = event.error.reason if event.error is not None and event.error.reason else None
            log.info("left %s: %s%s", room_name, event.reason, f" ({why})" if why else "")

    room = await asyncio.wait_for(
        rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint), 30)
    log.info("joined %s, answers from %s", room_name, config.chat_model)
    async with room:
        voice = rtc.AudioSource(OUT_RATE)
        await room.publish(voice)
        transport = PurpleumeTransport(room, voice, TransportParams(
            audio_in_enabled=True, audio_in_sample_rate=IN_RATE, audio_out_enabled=True, audio_out_sample_rate=OUT_RATE))
        for track in early:
            transport.offer(track)
        runner = WorkerRunner(handle_sigint=False)
        await runner.add_workers(build(config, transport))
        running = asyncio.create_task(runner.run())
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER and not running.done():
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            await runner.cancel()
            await asyncio.wait_for(asyncio.gather(running, return_exceptions=True), 10)


def load_env_file(path: str = ".env") -> None:
    """Reads KEY=value lines into the environment; what is set already wins."""
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except FileNotFoundError:
        return
    for line in lines:
        key, sep, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if sep and key and not key.startswith("#"):
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            os.environ.setdefault(key, value)


def quiet_logs() -> None:
    """Pipecat logs with loguru at DEBUG; keep INFO and up."""
    logger.remove()
    logger.add(sys.stderr, level=os.environ.get("PIPECAT_LOG_LEVEL") or "INFO")
    for noisy in ("httpx", "httpx2", "openai"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    quiet_logs()
    load_env_file()
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1] if len(sys.argv) > 1 else "pipecat-bot", config))


if __name__ == "__main__":
    main()
