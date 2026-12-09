"""An AI receptionist in a lobby room: it greets the caller, asks what the
call is about and, once it knows, has the server route the call.

    python receptionist.py <lobby room> <caller identity>

The language model may call one tool, route_call(team, reason). The server
decides (route in server.py): it checks which teams are open now, picks
another one when needed, and mints the caller's token for that team's room.
The receptionist hands the room and the token to the caller in a message
addressed to the caller only; the caller's page leaves the lobby and joins
the team's room, where a person picks up. Run on its own, this file routes
nowhere: it only shows what the model chose.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

from purpleume import AccessToken, Grants, ValidationError, rtc

from llm import LLMConfig, OpenAICompatible
from voice import CHUNK, RATE, Utterances, load_env_file, send

log = logging.getLogger("receptionist")

IDENTITY = "receptionist"
TEAMS = ("sales", "support", "billing")
MAX_TURNS = 4  # turns of the caller before the receptionist hands them to a person anyway
LEAVE_AFTER = 10.0  # seconds alone in the lobby before the receptionist leaves

GREETING = "Hello, thank you for calling. What can I help you with today?"
PROMPT = (
    "You are the receptionist of a company, on a voice call. The teams are sales (new customers, prices, "
    "demos), support (problems with the product, accounts, sign-in) and billing (invoices, payments, "
    "refunds). Find out in one or two short questions what the call is about, then call route_call. When "
    "the caller asks for a person, or you cannot tell, call route_call with team human. Speak in short "
    "sentences, in the caller's language; no lists, no markup."
)
ROUTE_TOOL = {
    "type": "function",
    "function": {
        "name": "route_call",
        "description": "Put the caller through to a team once you know what the call is about.",
        "parameters": {
            "type": "object",
            "properties": {
                "team": {"type": "string", "enum": [*TEAMS, "human"]},
                "reason": {"type": "string", "description": "One line for the person who picks up."},
            },
            "required": ["team", "reason"],
        },
    },
}


@dataclass(frozen=True)
class Route:
    """What the server decided: the team, its room and the caller's token for it."""

    team: str
    room: str
    token: str


# The server's decision: (team the model proposed, reason) -> a route, or None when no team is open.
Router = Callable[[str, str], Optional[Route]]


@dataclass(frozen=True)
class Config:
    api_secret: str
    llm: LLMConfig
    level: int = 500  # RMS of a 20 ms chunk (16-bit) above which it counts as speech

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
            level = int(env.get("AGENT_VAD_LEVEL") or 500)
        except ValueError:
            raise ValueError("AGENT_VAD_LEVEL must be a whole number") from None
        if not 1 <= level <= 32767:
            raise ValueError("AGENT_VAD_LEVEL must be between 1 and 32767")
        return cls(api_secret=secret, llm=LLMConfig.from_env(env), level=level)


def route_call(message: Dict[str, Any]) -> Optional[Dict[str, str]]:
    """The arguments of a route_call in the model's message, checked; None when it called nothing."""
    for call in message.get("tool_calls") or []:
        fn = call.get("function") if isinstance(call, dict) else None
        if not isinstance(fn, dict) or fn.get("name") != "route_call":
            continue
        try:
            args = json.loads(fn.get("arguments") or "{}")
        except ValueError:
            args = {}
        team = args.get("team") if isinstance(args, dict) else None
        reason = args.get("reason") if isinstance(args, dict) else None
        return {"team": team if team in TEAMS else "human",
                "reason": (reason if isinstance(reason, str) else "").strip()[:200] or "no reason given"}
    return None


class Receptionist:
    def __init__(self, room: rtc.Room, voice: rtc.AudioSource, config: Config, caller: str, router: Router,
                 llm: Optional[OpenAICompatible] = None) -> None:
        self.room, self.voice, self.config, self.caller, self.router = room, voice, config, caller, router
        self.llm = llm or OpenAICompatible(config.llm)
        self.history: List[Dict[str, Any]] = [{"role": "assistant", "content": GREETING}]
        self.routed: Optional[Route] = None
        self.closed = False  # no team was open
        self._turns = 0
        self._reply: Optional[asyncio.Task[None]] = None
        self._segments = 0

    @property
    def done(self) -> bool:
        return self.routed is not None or self.closed

    async def listen(self, track: rtc.RemoteAudioTrack) -> None:
        self._reply = asyncio.create_task(self.say(GREETING))
        stream = track.stream(RATE)
        utterances = Utterances(RATE, self.config.level)
        silence = bytes(int(RATE * CHUNK) * 2)
        try:
            while not self.done:
                try:
                    pcm = (await asyncio.wait_for(anext(stream), 0.1)).data
                except asyncio.TimeoutError:
                    if not utterances.talking:
                        continue
                    pcm = silence * 5  # nothing arrives from a muted microphone
                except StopAsyncIteration:
                    return
                heard = utterances.feed(pcm)
                if isinstance(heard, bytes) and heard and (self._reply is None or self._reply.done()):
                    self._reply = asyncio.create_task(self.turn(heard))
        finally:
            stream.close()

    async def turn(self, heard: bytes) -> None:
        try:
            text = await self.llm.transcribe(heard, RATE)
            if not text:
                return
            log.info("caller: %s", text)
            await self._transcript(text, self.caller)
            self.history.append({"role": "user", "content": text})
            self._turns += 1
            answer = await self.llm.chat([{"role": "system", "content": PROMPT}] + self.history, tools=[ROUTE_TOOL])
            routing = route_call(answer)
            if routing is None and self._turns >= MAX_TURNS:
                routing = {"team": "human", "reason": "the receptionist could not tell after %d turns" % self._turns}
            if routing is not None:
                await self.route(routing["team"], routing["reason"])
            elif answer.get("content"):
                self.history.append({"role": "assistant", "content": str(answer["content"])})
                await self.say(str(answer["content"]))
        except asyncio.CancelledError:
            raise
        except Exception as e:  # the call goes on
            log.error("no answer: %s", e)

    # purpleume:excerpt start
    async def route(self, team: str, reason: str) -> None:
        """The server decides where the call goes and mints the caller's token
        for that room; the lobby token never grants access there."""
        route = self.router(team, reason)
        if route is None:
            self.closed = True
            await self.say("I'm sorry, none of our teams is available right now. Please leave us a message on "
                           "the screen, and we will get back to you.")
            await send(self.room, json.dumps({"reason": reason}), "reception.closed", [self.caller])
            return
        log.info("routing %s to %s (%s)", self.caller, route.team, reason)
        await self.say("Thank you. I'm putting you through to our %s team now." % route.team)
        # Addressed to the caller only: nobody else in the lobby receives the token.
        delivered = await send(self.room, json.dumps({"team": route.team, "room": route.room, "token": route.token}),
                               "reception.route", [self.caller])
        if delivered:
            self.routed = route
    # purpleume:excerpt end

    async def say(self, text: str) -> None:
        log.info("receptionist: %s", text)
        await self._transcript(text, None)
        try:
            speech = await self.llm.speak(text, RATE)
        except Exception as e:  # the caption is on the screen anyway
            log.error("not spoken: %s", e)
            return
        await send(self.room, json.dumps({"state": "speaking"}), rtc.AGENT_STATE_TOPIC)
        await self.voice.push(speech)
        await self.voice.drain()
        await send(self.room, json.dumps({"state": "listening"}), rtc.AGENT_STATE_TOPIC)

    async def _transcript(self, text: str, speaker: Optional[str]) -> None:
        self._segments += 1
        try:
            await rtc.send_transcript(self.room, text[:1000], segment=str(self._segments), final=True, speaker=speaker)
        except rtc.RTCError as e:
            log.info("caption not sent: %s", e.code)

    async def close(self) -> None:
        if self._reply is not None:
            self._reply.cancel()
        await self.llm.close()


def mint_token(tokens: AccessToken, room: str) -> str:
    return tokens.mint(
        room=room,
        identity=IDENTITY,
        name="Receptionist",
        ttl=600,  # seconds to join; get_token supplies a new one when it has to reconnect
        max_resolution="audio",  # a voice-only lobby: participant minutes at a lower price
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


async def run(room_name: str, config: Config, caller: str, router: Router) -> None:
    """Joins the lobby and returns when the caller has left it (after being
    routed, or hanging up), when nobody came within a minute, or when the
    lobby has ended."""
    tokens = AccessToken(config.api_secret)

    async def mint() -> str:
        return mint_token(tokens, room_name)

    tracks: "asyncio.Queue[rtc.RemoteAudioTrack]" = asyncio.Queue()

    def on_event(room: rtc.Room, event: rtc.Event) -> None:
        if (isinstance(event, rtc.TrackSubscribed) and isinstance(event.track, rtc.RemoteAudioTrack)
                and event.publication.source == "microphone" and event.track.participant.identity == caller):
            tracks.put_nowait(event.track)
        elif isinstance(event, rtc.Disconnected):
            log.info("left %s: %s", room_name, event.reason)

    room = await rtc.connect(await mint(), subscribe="audio", messages=True, on_event=on_event, get_token=mint)
    log.info("joined the lobby %s for %s", room_name, caller)
    async with room:
        voice = rtc.AudioSource(RATE)
        await room.publish(voice)
        receptionist = Receptionist(room, voice, config, caller, router)
        listening: Optional["asyncio.Task[None]"] = None
        try:
            track = await asyncio.wait_for(tracks.get(), 60)
            listening = asyncio.create_task(receptionist.listen(track))
            alone = 0.0
            while room.state != "disconnected" and alone < LEAVE_AFTER:
                await asyncio.sleep(1)
                alone = alone + 1 if room.participant(caller) is None else 0.0
        except asyncio.TimeoutError:
            log.info("the caller did not come")
        finally:
            if listening is not None:
                listening.cancel()
                await asyncio.gather(listening, return_exceptions=True)
            await receptionist.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_env_file()
    try:
        config = Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    if len(sys.argv) < 3:
        sys.exit("python receptionist.py <lobby room> <caller identity>")

    def show_only(team: str, reason: str) -> Optional[Route]:
        log.info("the model chose %s: %s (run server.py to route for real)", team, reason)
        return None

    asyncio.run(run(sys.argv[1], config, sys.argv[2], show_only))


if __name__ == "__main__":
    main()
