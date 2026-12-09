"""Serves the support call page, signs connection tokens by role, and sends a
tone scorer into each call.

    python server.py

POST /api/token checks the passcode of the role (CUSTOMER_PASSCODE for
customers, STAFF_PASSCODE for support agents and supervisors), signs a
token for the ticket's room and starts the scorer there when a customer or
an agent joins. GET /healthz answers 200 while the process runs, also when a
setting is missing (the log and /api/token say which).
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

import scorer

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
TICKET = re.compile(r"^[0-9]{1,10}$")
ROLES = {"customer": "CUSTOMER_PASSCODE", "agent": "STAFF_PASSCODE", "supervisor": "STAFF_PASSCODE"}

FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("public/style.css", "text/css; charset=utf-8"),
}


class Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def check_passcode(given: object, expected: str, name: str) -> None:
    """The passcodes stand in for your sign-in."""
    if len(expected) < 12:
        raise Refused(503, "Set %s to 12 or more characters" % name)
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
        max_resolution="audio",  # a voice-only call: participant minutes at a lower price
        # Written out: a token without grants allows everything. Nobody on the
        # page sends messages, so every line and score comes from the scorer;
        # the scorer decides who receives them.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )


class Scorers:
    """One scorer per call, at most MAX_CALLS at a time. Lives on the event
    loop of the main thread; the HTTP threads call ensure()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: scorer.Config, limit: int) -> None:
        self.loop, self.config, self.limit = loop, config, limit
        self.tasks: Dict[str, "asyncio.Future[None]"] = {}
        self._lock = threading.Lock()

    def ensure(self, room: str) -> None:
        with self._lock:
            for name in [r for r, t in self.tasks.items() if t.done()]:
                del self.tasks[name]
            if room in self.tasks:
                return
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Every scorer is busy. Try again in a minute.")
            self.tasks[room] = asyncio.run_coroutine_threadsafe(self._run(room), self.loop)

    async def _run(self, room: str) -> None:
        try:
            await scorer.run(room, self.config)
        except Exception as e:
            log.error("the scorer could not stay in %s: %s", room, e)


def token_response(body: Dict[str, object], env: Dict[str, str], config: Optional[scorer.Config],
                   problem: Optional[str], scorers: Optional[Scorers]) -> Dict[str, object]:
    role = body.get("role")
    if not isinstance(role, str) or role not in ROLES:
        raise Refused(400, "Choose customer, agent or supervisor")
    check_passcode(body.get("passcode"), env.get(ROLES[role], ""), ROLES[role])
    if config is None or scorers is None:
        raise Refused(503, problem or "not configured")
    ticket, name, identity = body.get("ticket"), body.get("name"), body.get("identity")
    if not isinstance(ticket, str) or not TICKET.match(ticket):
        raise Refused(400, "A ticket number is 1 to 10 digits")
    if not isinstance(name, str) or not 0 < len(name.strip()) <= 40:
        raise Refused(400, "Type your name (up to 40 characters)")
    if identity is None:
        identity = role + "-" + secrets.token_hex(3)
    elif not isinstance(identity, str) or not re.fullmatch(role + r"-[0-9a-f]{6}", identity):
        raise Refused(400, "Unknown identity")  # the SDK asks again with the identity it was given
    room = scorer.room_for(ticket)
    if role != "supervisor":  # a supervisor only watches calls that are going on
        scorers.ensure(room)
    token = mint_person_token(AccessToken(config.api_secret), room, identity, name.strip())
    return {"token": token, "identity": identity, "room": room, "scorer": scorer.IDENTITY}


def make_handler(env: Dict[str, str], config: Optional[scorer.Config], problem: Optional[str],
                 scorers: Optional[Scorers]) -> type:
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
                self.send_json(200, token_response(body, env, config, problem, scorers))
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
            pass  # tokens travel in bodies, never in URLs; keep the console for the scorers

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[scorer.Config] = None
    problem: Optional[str] = None
    try:
        config = scorer.Config.from_env(env)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    scorers = None
    if config is not None:
        scorers = Scorers(asyncio.get_running_loop(), config, int(env.get("MAX_CALLS") or 4))
    httpd = ThreadingHTTPServer(("", port), make_handler(env, config, problem, scorers))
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
    scorer.load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
