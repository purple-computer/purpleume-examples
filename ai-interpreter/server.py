"""Serves the session page, signs connection tokens, and sends an interpreter
to each new session.

    python server.py

POST /api/token checks ROOM_PASSCODE, the name and the language; without a
session code it picks a new room and starts an interpreter there, with a code
it adds the person to that session (at most PEOPLE). GET /healthz answers 200 while the process runs, also
when a setting is missing (the log and /api/token say which).
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import agent
from translate import LANGUAGES

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
ROOM_PREFIX = "interp-"
PEOPLE = 4  # per session, besides the interpreter
NAME = re.compile(r"^[^\W_][\w .'-]{0,23}$")  # letters and digits of any script, spaces, . ' -

FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("public/style.css", "text/css; charset=utf-8"),
}


class Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def check_passcode(given: object, expected: str) -> None:
    """The passcode stands in for your sign-in."""
    if len(expected) < 12:
        raise Refused(503, "Set ROOM_PASSCODE to 12 or more characters")
    given = given if isinstance(given, str) else ""
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise Refused(401, "Wrong passcode")


def mint_person_token(tokens: AccessToken, room: str, identity: str, name: str, language: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,
        # The interpreter reads each person's language from here.
        metadata=json.dumps({"language": language}),
        ttl=600,  # seconds to join; people already in the session stay connected
        max_resolution="audio",  # the same voice-only room as the interpreter
        # Written out: a token without grants allows everything. People
        # receive messages but cannot send any, so every caption comes from the interpreter.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )


def check_language(given: object) -> str:
    if not isinstance(given, str) or given not in LANGUAGES:
        raise Refused(400, "Pick one of the languages: " + ", ".join(LANGUAGES))
    return given


def check_name(given: object) -> str:
    name = given.strip() if isinstance(given, str) else ""
    if not NAME.match(name):
        raise Refused(400, "Pick a name of 1 to 24 letters")
    return name


class Sessions:
    """One interpreter per session, at most MAX_CONVERSATIONS sessions at a
    time. Lives on the event loop of the main thread; the HTTP threads call
    open(), sit() and seated()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: agent.Config, limit: int, prefix: str = ROOM_PREFIX) -> None:
        self.loop, self.config, self.limit, self.prefix = loop, config, limit, prefix
        self.tasks: Dict[str, "asyncio.Future[None]"] = {}
        self.people: Dict[str, Dict[str, Tuple[str, str]]] = {}  # room -> identity -> (name, language)
        self._lock = threading.Lock()

    def _active(self, room: str) -> bool:
        task = self.tasks.get(room)
        return task is not None and not task.done()

    def open(self, speak: bool) -> str:
        with self._lock:
            for room in [r for r, t in self.tasks.items() if t.done()]:
                del self.tasks[room]
                self.people.pop(room, None)
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Every interpreter is busy. Try again in a minute.")
            room = self.prefix + secrets.token_hex(4)
            self.people[room] = {}
            self.tasks[room] = asyncio.run_coroutine_threadsafe(self._run(room, speak), self.loop)
            return room

    def sit(self, room: str, name: str, language: str) -> str:
        """A place in the session for a new person; returns the identity."""
        with self._lock:
            people = self.people.get(room)
            if people is None or not self._active(room):
                raise Refused(404, "There is no such session")
            if len(people) >= PEOPLE:
                raise Refused(409, "This session is full")
            identity = "person-" + secrets.token_hex(3)
            people[identity] = (name, language)
            return identity

    def seated(self, room: str, identity: str) -> Optional[Tuple[str, str]]:
        """The name and language of a person in a session that is going on."""
        with self._lock:
            return self.people.get(room, {}).get(identity) if self._active(room) else None

    async def _run(self, room: str, speak: bool) -> None:
        try:
            await agent.run(room, self.config, speak)
        except Exception as e:
            log.error("the interpreter could not stay in %s: %s", room, e)


def token_response(body: Dict[str, object], passcode: str, config: Optional[agent.Config],
                   problem: Optional[str], sessions: Optional[Sessions]) -> Dict[str, object]:
    check_passcode(body.get("passcode"), passcode)
    if config is None or sessions is None:
        raise Refused(503, problem or "not configured")
    tokens = AccessToken(config.api_secret)
    session, identity = body.get("session"), body.get("identity")
    if identity is not None:
        # A new token for a person in a session (the SDK asks when it reconnects).
        seat = sessions.seated(session, identity) if isinstance(session, str) and isinstance(identity, str) else None
        if seat is None:
            raise Refused(404, "This session has ended")
        return {"token": mint_person_token(tokens, session, identity, *seat)}
    name = check_name(body.get("name"))
    language = check_language(body.get("language"))
    if session is None or session == "":
        # The person who opens the session decides whether translations are also spoken.
        session = sessions.open(speak=body.get("voice") is True)
    elif not isinstance(session, str):
        raise Refused(400, "Send the session code as text")
    session = session.strip()
    identity = sessions.sit(session, name, language)
    return {"token": mint_person_token(tokens, session, identity, name, language), "session": session,
            "identity": identity, "agent": agent.IDENTITY}


def make_handler(passcode: str, config: Optional[agent.Config], problem: Optional[str],
                 sessions: Optional[Sessions]) -> type:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/healthz":
                return self.send_json(200, {"ok": True})
            file = FILES.get(path)
            if file is None:
                return self.send_json(404, {"error": "not found"})
            body = (HERE / file[0]).read_bytes()
            self.send_response(200)
            self.send_header("content-type", file[1])
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:
            if urlsplit(self.path).path != "/api/token":
                return self.send_json(404, {"error": "not found"})
            try:
                length = int(self.headers.get("content-length") or 0)
                if not 0 < length <= 4096:
                    raise Refused(400, "Send a JSON body")
                try:
                    body = json.loads(self.rfile.read(length))
                except ValueError:
                    raise Refused(400, "Send a JSON body") from None
                if not isinstance(body, dict):
                    raise Refused(400, "Send a JSON object")
                self.send_json(200, token_response(body, passcode, config, problem, sessions))
            except Refused as e:
                self.send_json(e.status, {"error": str(e)})

        def send_json(self, status: int, body: object) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("cache-control", "no-store")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format: str, *args: object) -> None:
            pass  # tokens travel in bodies, never in URLs; keep the console for the agents

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[agent.Config] = None
    problem: Optional[str] = None
    try:
        config = agent.Config.from_env(env)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    sessions = None
    if config is not None:
        sessions = Sessions(asyncio.get_running_loop(), config, int(env.get("MAX_CONVERSATIONS") or 4),
                            env.get("ROOM_PREFIX") or ROOM_PREFIX)
    handler = make_handler(env.get("ROOM_PASSCODE", ""), config, problem, sessions)
    httpd = ThreadingHTTPServer(("", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d" % port, flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    os.chdir(HERE)
    agent.load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
