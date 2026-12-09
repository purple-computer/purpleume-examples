"""A participant that tells a blind or low-vision person what their camera
sees, in a purpleUMe room.

    python describer.py <room>

The person holds a button and asks a question. When they let go, the
describer takes one picture from their camera track, sends it with the
question to a vision model, speaks the answer on its audio track and sends it
as a caption, which the page reads out through the screen reader. A question
soon after an answer is a follow-up about the same picture. server.py starts
one for every session of its page.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from dataclasses import dataclass
from typing import Awaitable, Dict, List, Optional

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLM, SPEECH_RATE, LLMConfig, to_jpeg

log = logging.getLogger("describer")

RATE = SPEECH_RATE  # Hz: what the describer hears and speaks, 16-bit mono PCM
IDENTITY = "describer"
ASK_TOPIC = "describe.ask"  # page -> describer: {"state": "start"}, {"state": "end"} or {"text": "..."}
TAIL = 0.4  # seconds of sound still on their way after the button is released
LONGEST_QUESTION = 30.0  # seconds
PICTURE_WAIT = 5.0  # seconds to wait for a picture from the camera
LEAVE_AFTER = 30.0  # seconds alone in the room before the describer leaves


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
    follow_up: float = 60.0  # seconds after an answer in which a question is about the same picture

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
        try:
            follow_up = float(env.get("FOLLOW_UP_SECONDS") or 60)
        except ValueError:
            raise ValueError("FOLLOW_UP_SECONDS must be a number") from None
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), follow_up=max(0.0, follow_up))


@dataclass(frozen=True)
class Picture:
    jpeg: bytes
    size: str  # "1280x720"


class Describer:
    def __init__(self, room: rtc.Room, audio: rtc.AudioSource, config: Config, llm: Optional[LLM] = None) -> None:
        self.room, self.audio, self.config = room, audio, config
        self.llm = llm or LLM(config.llm)
        self.camera: Optional[rtc.RemoteVideoTrack] = None
        self.picture: Optional[Picture] = None  # what the current questions are about
        self.history: List[Dict[str, str]] = []  # questions and answers about that picture
        self.answered = float("-inf")  # when the last answer was given (loop time)
        self._recording: Optional[bytearray] = None
        self._answer: Optional["asyncio.Task[None]"] = None
        self._segments = 0

    def on_track(self, track: rtc.RemoteAudioTrack | rtc.RemoteVideoTrack) -> Optional[Awaitable[None]]:
        if isinstance(track, rtc.RemoteVideoTrack) and track.publication.source == "camera":
            # Labels and small print need pixels: ask for the top simulcast layer.
            track.publication.set_quality("high")
            self.camera = track
        elif isinstance(track, rtc.RemoteAudioTrack) and track.publication.source == "microphone":
            return self._listen(track)
        return None

    async def _listen(self, track: rtc.RemoteAudioTrack) -> None:
        """Keeps the sound only while the button is held."""
        async for chunk in track.stream(RATE):
            if self._recording is not None and len(self._recording) < LONGEST_QUESTION * RATE * 2:
                self._recording += chunk.data

    def on_message(self, message: rtc.Message) -> None:
        if message.topic != ASK_TOPIC or message.sender is None:
            return
        try:
            body = json.loads(message.payload)
        except ValueError:
            return
        if not isinstance(body, dict):
            return
        asker = message.sender.identity
        if body.get("state") == "start":
            self._stop()  # a new question stops the answer being spoken
            self._recording = bytearray()
        elif body.get("state") == "end" and self._recording is not None:
            self._start(self._spoken_question(asker))
        elif isinstance(body.get("text"), str) and body["text"].strip():
            self._stop()
            self._start(self._ask(body["text"].strip()[:500], asker))

    async def _spoken_question(self, asker: str) -> None:
        await asyncio.sleep(TAIL)
        sound, self._recording = bytes(self._recording or b""), None
        if len(sound) < 0.3 * RATE * 2:
            return  # a tap, not a question
        await self._state("thinking")
        await self._ask(await self.llm.transcribe(sound, RATE), asker)

    # purpleume:excerpt start
    async def _ask(self, question: str, asker: str) -> None:
        if not question:
            return
        await self._state("thinking")
        await self._caption(question, speaker=asker)
        loop = asyncio.get_running_loop()
        if self.picture is None or loop.time() - self.answered > self.config.follow_up:
            frame = await self._take_picture()  # one picture, now; none is kept between questions
            if frame is None:
                await self._say("I cannot see the camera. Point it at what you want to know about and ask again.")
                return
            jpeg = await asyncio.to_thread(to_jpeg, frame.to_i420(), frame.width, frame.height)
            self.picture, self.history = Picture(jpeg, "%dx%d" % (frame.width, frame.height)), []
        answer = await self.llm.describe(question, self.picture.jpeg, self.picture.size, self.history[-8:])
        self.history += [{"role": "user", "content": question}, {"role": "assistant", "content": answer}]
        await self._say(answer)
        self.answered = loop.time()

    async def _take_picture(self) -> Optional[rtc.VideoFrame]:
        """The next picture of the camera that may be shown. Opening a stream
        asks the phone for a keyframe; closing it stops the decoding."""
        if self.camera is None or self.camera.ended:
            return None
        stream = self.camera.stream()
        try:
            async with asyncio.timeout(PICTURE_WAIT):
                async for frame in stream:
                    if not self.camera.publication.concealed:  # moderation: never describe a hidden picture
                        return frame
        except TimeoutError:
            pass
        finally:
            stream.close()
        return None

    # purpleume:excerpt end

    async def _say(self, text: str) -> None:
        """The caption first, for the screen reader; then the voice."""
        await self._caption(text)
        await self._state("speaking")
        async for pcm in self.llm.speak(text):
            await self.audio.push(pcm)
        await self.audio.drain()

    def _start(self, work: Awaitable[None]) -> None:
        async def run() -> None:
            try:
                await work
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log.error("no answer: %s", e)
                await self._send(rtc.send_transcript(self.room, "Something went wrong. Please ask again.",
                                                     segment=self._next_segment()))
            await self._state("listening")

        self._answer = asyncio.create_task(run())

    def _stop(self) -> None:
        if self._answer is not None and not self._answer.done():
            self._answer.cancel()
            self.audio.clear()

    async def _state(self, state: rtc.AgentState) -> None:
        await self._send(rtc.send_agent_state(self.room, state))

    def _next_segment(self) -> str:
        self._segments += 1
        return str(self._segments)

    async def _caption(self, text: str, speaker: Optional[str] = None) -> None:
        await self._send(rtc.send_transcript(self.room, text[:1000], segment=self._next_segment(), final=True,
                                             speaker=speaker, language=self.config.llm.language))

    async def _send(self, sending: Awaitable[object]) -> None:
        try:
            await sending
        except rtc.RTCError as e:
            log.debug("message not sent: %s", e.code)

    async def close(self) -> None:
        self._stop()
        await self.llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Describer",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="720p",  # the room class of the camera it looks at
        # Written out: a token without grants allows everything. The describer
        # speaks (microphone only), receives the camera, and sends captions.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config) -> None:
    """Joins the room and returns when the describer has been alone in it for
    LEAVE_AFTER seconds, or when the room has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    describer: Optional[Describer] = None
    early: list = []
    tasks: set = set()

    def offer(item: object) -> None:
        assert describer is not None
        if isinstance(item, rtc.Message):
            describer.on_message(item)
            return
        work = describer.on_track(item)  # type: ignore[arg-type]
        if work is not None:
            task = asyncio.ensure_future(work)
            tasks.add(task)
            task.add_done_callback(tasks.discard)

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if isinstance(event, rtc.TrackSubscribed):
            offer(event.track) if describer is not None else early.append(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    def on_message(room: rtc.Room, message: rtc.Message) -> None:
        offer(message) if describer is not None else early.append(message)

    room = await rtc.connect(await mint(), subscribe="all", messages=True, on_event=on_event,
                             on_message=on_message, get_token=mint)
    log.info("joined %s, describing with %s", room_name, config.llm.vision_model)
    async with room:
        audio = rtc.AudioSource(RATE)
        await room.publish(audio)
        describer = Describer(room, audio, config)
        for item in early:
            offer(item)
        await describer._state("listening")
        try:
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if not room.participants else 0.0
        finally:
            for task in list(tasks):
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await describer.close()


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


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    if len(sys.argv) != 2:
        sys.exit("python describer.py <room>")
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    asyncio.run(run(sys.argv[1], config))


if __name__ == "__main__":
    main()
