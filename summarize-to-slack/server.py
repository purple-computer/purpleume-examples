"""Serves the meeting page, signs connection tokens, and sends a note-taker
into each new meeting.

    python server.py

POST /api/token checks ROOM_PASSCODE. Without a room it starts a new meeting
and its note-taker; with the room of a meeting that is still running, it
returns a token for that meeting. GET /healthz answers 200 while the process
runs, also when a setting is missing (the log and the API say which).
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

import notetaker

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
ROOM_PREFIX = "meeting-"
PERSON = re.compile(r"^person-[0-9a-f]{6}$")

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


def clean_name(name: object) -> str:
    """The display name: printable, one line, at most 40 characters."""
    text = " ".join(name.split()) if isinstance(name, str) else ""
    text = "".join(c for c in text if c.isprintable())[:40].strip()
    if not text:
        raise Refused(400, "Type your name")
    return text


def mint_person_token(tokens: AccessToken, room: str, identity: str, name: str) -> str:
    """People may speak and listen, but not send messages: every caption on
    the page comes from the note-taker."""
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,
        ttl=600,  # seconds to join; people already in the meeting stay connected
        max_resolution="audio",  # a voice meeting; the same in the whole room
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )


class Meetings:
    """One note-taker per meeting, at most MAX_MEETINGS at a time. Lives on
    the event loop of the main thread; the HTTP threads call its methods."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: notetaker.Config, limit: int, prefix: str = ROOM_PREFIX) -> None:
        self.loop, self.config, self.limit, self.prefix = loop, config, limit, prefix
        self.running: Dict[str, "asyncio.Future[None]"] = {}
        self._lock = threading.Lock()

    def start(self) -> str:
        with self._lock:
            for room in [r for r, task in self.running.items() if task.done()]:
                del self.running[room]
            if len(self.running) >= self.limit:
                raise Refused(503, "Every note-taker is busy. Try again in a minute.")
            room = self.prefix + secrets.token_hex(4)
            self.running[room] = asyncio.run_coroutine_threadsafe(self._run(room), self.loop)
            return room

    def is_running(self, room: object) -> bool:
        with self._lock:
            task = self.running.get(room) if isinstance(room, str) else None
            return task is not None and not task.done()

    async def _run(self, room: str) -> None:
        try:
            await notetaker.run(room, self.config)
        except Exception as e:
            log.error("the note-taker could not stay in %s: %s", room, e)


def json_body(raw: bytes) -> Dict[str, object]:
    try:
        body = json.loads(raw)
    except ValueError:
        raise Refused(400, "Send a JSON body") from None
    if not isinstance(body, dict):
        raise Refused(400, "Send a JSON object")
    return body


class API:
    def __init__(self, passcode: str, config: Optional[notetaker.Config], problem: Optional[str], meetings: Optional[Meetings]) -> None:
        self.passcode, self.config, self.problem, self.meetings = passcode, config, problem, meetings

    def token(self, body: Dict[str, object]) -> Dict[str, object]:
        """POST /api/token: a new meeting, or a seat in one that is running."""
        check_passcode(body.get("passcode"), self.passcode)
        name = clean_name(body.get("name"))
        if self.config is None or self.meetings is None:
            raise Refused(503, self.problem or "not configured")
        room = body.get("room")
        if room is None:
            room = self.meetings.start()
        elif not self.meetings.is_running(room):
            raise Refused(404, "This meeting has ended")
        assert isinstance(room, str)
        identity = body.get("identity")  # sent again by the page when it reconnects
        if not (isinstance(identity, str) and PERSON.match(identity)):
            identity = "person-" + secrets.token_hex(3)
        token = mint_person_token(AccessToken(self.config.api_secret), room, identity, name)
        return {"token": token, "room": room, "identity": identity, "notetaker": notetaker.IDENTITY}


def make_handler(api: API) -> type:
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
                self.send_json(200, api.token(json_body(self.rfile.read(length))))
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
            pass  # tokens travel in bodies, never in URLs; keep the console for the note-takers

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[notetaker.Config] = None
    problem: Optional[str] = None
    try:
        config = notetaker.Config.from_env(env)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    meetings = None
    if config is not None:
        meetings = Meetings(asyncio.get_running_loop(), config, int(env.get("MAX_MEETINGS") or 4), env.get("ROOM_PREFIX") or ROOM_PREFIX)
    httpd = ThreadingHTTPServer(("", port), make_handler(API(env.get("ROOM_PASSCODE", ""), config, problem, meetings)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d" % port, flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # its log would show the webhook URL
    os.chdir(HERE)
    notetaker.load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
