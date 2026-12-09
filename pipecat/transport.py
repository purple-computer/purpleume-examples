"""A Pipecat transport around a purpleUMe room (purpleume.rtc).

The input side reads the caller's microphone as 16-bit mono PCM and pushes it
into the pipeline as InputAudioRawFrame. The output side writes the pipeline's
audio into an rtc.AudioSource that the room sends as the agent's microphone,
at the pace it is played, and drops what is queued when the caller interrupts.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Optional

from pipecat.frames.frames import (
    CancelFrame,
    EndFrame,
    Frame,
    InputAudioRawFrame,
    InterruptionFrame,
    OutputAudioRawFrame,
    StartFrame,
)
from pipecat.processors.frame_processor import FrameDirection
from pipecat.transports.base_input import BaseInputTransport
from pipecat.transports.base_output import BaseOutputTransport
from pipecat.transports.base_transport import BaseTransport, TransportParams
from purpleume import rtc

log = logging.getLogger("transport")

AHEAD = 0.1  # seconds of audio queued in the room before write_audio_frame returns


class PurpleumeInputTransport(BaseInputTransport):
    def __init__(self, transport: "PurpleumeTransport", params: TransportParams, **kwargs: object) -> None:
        super().__init__(params, **kwargs)
        self._transport = transport
        self._reading: Optional[asyncio.Task[None]] = None

    async def start(self, frame: StartFrame) -> None:
        await super().start(frame)
        await self.set_transport_ready(frame)
        if self._reading is None:
            self._reading = self.create_task(self._read())

    async def stop(self, frame: EndFrame) -> None:
        await self._stop_reading()
        await super().stop(frame)

    async def cancel(self, frame: CancelFrame) -> None:
        await self._stop_reading()
        await super().cancel(frame)

    async def _stop_reading(self) -> None:
        if self._reading is not None:
            await self.cancel_task(self._reading)
            self._reading = None

    async def _read(self) -> None:
        """The microphone of one caller at a time, as audio frames."""
        while True:
            track = await self._transport.tracks.get()
            if track.ended:
                continue
            self._transport.caller = track.participant.identity
            stream = track.stream(self.sample_rate)  # 16-bit mono PCM at the pipeline's rate
            try:
                async for chunk in stream:
                    await self.push_audio_frame(
                        InputAudioRawFrame(audio=chunk.data, sample_rate=self.sample_rate, num_channels=1))
            finally:
                stream.close()


# purpleume:excerpt start
class PurpleumeOutputTransport(BaseOutputTransport):
    def __init__(self, transport: "PurpleumeTransport", params: TransportParams, **kwargs: object) -> None:
        super().__init__(params, **kwargs)
        self._transport = transport

    async def start(self, frame: StartFrame) -> None:
        await super().start(frame)
        await self.set_transport_ready(frame)

    async def write_audio_frame(self, frame: OutputAudioRawFrame) -> bool:
        voice = self._transport.voice
        await voice.push(frame.audio)  # at self.sample_rate, the rate of the AudioSource
        # Return at the pace the room plays it, like a sound card, so that
        # Pipecat knows when the agent speaks and an interruption drops little.
        while voice.queued > AHEAD:
            await asyncio.sleep(0.01)
        return True

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if isinstance(frame, InterruptionFrame):
            dropped = self._transport.voice.clear()  # the caller talks over the agent
            if dropped:
                log.info("interrupted, %.1f seconds not spoken", dropped)
# purpleume:excerpt end


class PurpleumeTransport(BaseTransport):
    """``room`` is joined already; ``voice`` is published in it and has the
    sample rate of the pipeline's output. Call ``offer`` with each microphone
    track the room subscribes to."""

    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, params: TransportParams) -> None:
        super().__init__()
        self.room, self.voice = room, voice
        self.tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()
        self.caller: Optional[str] = None
        self._input = PurpleumeInputTransport(self, params, name="purpleume-in")
        self._output = PurpleumeOutputTransport(self, params, name="purpleume-out")

    def offer(self, track: rtc.RemoteAudioTrack) -> None:
        self.tracks.put_nowait(track)

    def input(self) -> PurpleumeInputTransport:
        return self._input

    def output(self) -> PurpleumeOutputTransport:
        return self._output
