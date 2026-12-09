"""Serves the call page, signs connection tokens, and sends a captioner into
each room that people join.

    python server.py

POST /api/token checks ROOM_PASSCODE, signs a token for the room and starts
the captioner there if it is not in it yet. GET /healthz answers 200 while
the process runs, also when a setting is missing (the log and /api/token say
which).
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

import captioner

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
ROOM = re.compile(r"^[a-z0-9][a-z0-9-]{2,39}$")
PERSON = re.compile(r"^user-[0-9a-f]{6}$")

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


def mint_person_token(tokens: AccessToken, room: str, identity: str, name: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,
        ttl=600,  # seconds to join; people already in the call stay connected
        max_resolution="720p",
        # Written out: a token without grants allows everything. People
        # receive messages but cannot send any, so every caption comes from
        # the captioner.
        grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
    )


class Captioners:
    """One captioner per room, at most MAX_ROOMS at a time: one machine runs
    one model for all of them. Lives on the event loop of the main thread;
    the HTTP threads call ensure()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: captioner.Config, limit: int) -> None:
        self.loop, self.config, self.limit = loop, config, limit
        self.whisper = captioner.Whisper(config.whisper)  # one model for every room
        self.tasks: Dict[str, "asyncio.Future[None]"] = {}
        self._lock = threading.Lock()

    def ensure(self, room: str) -> None:
        with self._lock:
            for name in [r for r, t in self.tasks.items() if t.done()]:
                del self.tasks[name]
            if room in self.tasks:
                return
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Captions are on in as many rooms as this machine takes. Try again later.")
            self.tasks[room] = asyncio.run_coroutine_threadsafe(self._run(room), self.loop)

    async def _run(self, room: str) -> None:
        try:
            await captioner.run(room, self.config, self.whisper)
        except Exception as e:
            log.error("the captioner could not stay in %s: %s", room, e)


def token_response(body: Dict[str, object], passcode: str, config: Optional[captioner.Config],
                   problem: Optional[str], captioners: Optional[Captioners]) -> Dict[str, object]:
    check_passcode(body.get("passcode"), passcode)
    if config is None or captioners is None:
        raise Refused(503, problem or "not configured")
    room, name, identity = body.get("room"), body.get("name"), body.get("identity")
    if not isinstance(room, str) or not ROOM.match(room):
        raise Refused(400, "A room name is 3 to 40 lowercase letters, digits and hyphens")
    if not isinstance(name, str) or not 0 < len(name.strip()) <= 40:
        raise Refused(400, "Type your name (up to 40 characters)")
    if identity is None:
        identity = "user-" + secrets.token_hex(3)
    elif not isinstance(identity, str) or not PERSON.match(identity):
        raise Refused(400, "Unknown identity")  # the SDK asks again with the identity it was given
    captioners.ensure(room)
    token = mint_person_token(AccessToken(config.api_secret), room, identity, name.strip())
    return {"token": token, "identity": identity, "captioner": captioner.IDENTITY}


def make_handler(passcode: str, config: Optional[captioner.Config], problem: Optional[str],
                 captioners: Optional[Captioners]) -> type:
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
                self.send_json(200, token_response(body, passcode, config, problem, captioners))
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
            pass  # tokens travel in bodies, never in URLs; keep the console for the captioners

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[captioner.Config] = None
    problem: Optional[str] = None
    try:
        config = captioner.Config.from_env(env)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    captioners = None
    if config is not None:
        captioners = Captioners(asyncio.get_running_loop(), config, int(env.get("MAX_ROOMS") or 4))
    handler = make_handler(env.get("ROOM_PASSCODE", ""), config, problem, captioners)
    httpd = ThreadingHTTPServer(("", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d" % port, flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    for noisy in ("httpx", "httpx2", "huggingface_hub", "faster_whisper"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    os.chdir(HERE)
    captioner.load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
