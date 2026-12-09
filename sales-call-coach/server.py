"""Serves the call page, signs connection tokens, and sends a coach into each
new sales call.

    python server.py

POST /api/calls checks SELLER_PASSCODE, picks a new room, starts a coach
there and returns the salesperson's token and an invite code for the
customer. POST /api/join exchanges the invite code for the customer's token.
GET /healthz answers 200 while the process runs, also when a setting is
missing (the log and the API say which).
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
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import coach

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
ROOM_PREFIX = "coach-"
CUSTOMER = re.compile(r"^customer-[0-9a-f]{6}$")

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
    """The passcode stands in for the salesperson's sign-in."""
    if len(expected) < 12:
        raise Refused(503, "Set SELLER_PASSCODE to 12 or more characters")
    given = given if isinstance(given, str) else ""
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise Refused(401, "Wrong passcode")


def mint_person_token(tokens: AccessToken, room: str, identity: str, name: str) -> str:
    """The salesperson and the customer get the same rights: camera and
    microphone, and no messages. Only the coach sends messages, so every hint
    on the salesperson's page comes from it."""
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,
        ttl=600,  # seconds to join; people already in the call stay connected
        max_resolution="720p",
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
    )


@dataclass
class Call:
    room: str
    seller: str
    invite: str
    task: "asyncio.Future[None]"


class Calls:
    """One coach per call, at most MAX_CALLS at a time. Lives on the event
    loop of the main thread; the HTTP threads call its methods."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: coach.Config, limit: int, prefix: str = ROOM_PREFIX) -> None:
        self.loop, self.config, self.limit, self.prefix = loop, config, limit, prefix
        self.calls: Dict[str, Call] = {}
        self._lock = threading.Lock()

    def start(self) -> Call:
        with self._lock:
            for room in [r for r, c in self.calls.items() if c.task.done()]:
                del self.calls[room]
            if len(self.calls) >= self.limit:
                raise Refused(503, "Every coach is busy. Try again in a minute.")
            room, seller = self.prefix + secrets.token_hex(4), "seller-" + secrets.token_hex(3)
            task = asyncio.run_coroutine_threadsafe(self._run(room, seller), self.loop)
            call = Call(room, seller, secrets.token_urlsafe(16), task)
            self.calls[room] = call
            return call

    def by_room(self, room: object) -> Optional[Call]:
        with self._lock:
            call = self.calls.get(room) if isinstance(room, str) else None
            return call if call is not None and not call.task.done() else None

    def by_invite(self, invite: object) -> Optional[Call]:
        if not isinstance(invite, str):
            return None
        with self._lock:
            for call in self.calls.values():
                if hmac.compare_digest(call.invite.encode(), invite.encode()) and not call.task.done():
                    return call
        return None

    async def _run(self, room: str, seller: str) -> None:
        try:
            await coach.run(room, seller, self.config)
        except Exception as e:
            log.error("the coach could not stay in %s: %s", room, e)


def json_body(raw: bytes) -> Dict[str, object]:
    try:
        body = json.loads(raw)
    except ValueError:
        raise Refused(400, "Send a JSON body") from None
    if not isinstance(body, dict):
        raise Refused(400, "Send a JSON object")
    return body


class API:
    def __init__(self, passcode: str, config: Optional[coach.Config], problem: Optional[str], calls: Optional[Calls]) -> None:
        self.passcode, self.config, self.problem, self.calls = passcode, config, problem, calls

    def _ready(self) -> Tuple[AccessToken, Calls]:
        if self.config is None or self.calls is None:
            raise Refused(503, self.problem or "not configured")
        return AccessToken(self.config.api_secret), self.calls

    def seller(self, body: Dict[str, object]) -> Dict[str, object]:
        """POST /api/calls: a new call, or a new token for the salesperson's call."""
        check_passcode(body.get("passcode"), self.passcode)
        tokens, calls = self._ready()
        if body.get("room") is not None:  # the SDK asks when it reconnects
            call = calls.by_room(body.get("room"))
            if call is None:
                raise Refused(404, "This call has ended")
            return {"token": mint_person_token(tokens, call.room, call.seller, "Salesperson")}
        call = calls.start()
        return {"token": mint_person_token(tokens, call.room, call.seller, "Salesperson"), "room": call.room,
                "identity": call.seller, "coach": coach.IDENTITY, "invite": call.invite}

    def customer(self, body: Dict[str, object]) -> Dict[str, object]:
        """POST /api/join: the customer's token, for whoever has the invite code."""
        tokens, calls = self._ready()
        call = calls.by_invite(body.get("invite"))
        if call is None:
            raise Refused(404, "This invitation is not valid, or the call has ended")
        identity = body.get("identity")
        if not (isinstance(identity, str) and CUSTOMER.match(identity)):
            identity = "customer-" + secrets.token_hex(3)
        return {"token": mint_person_token(tokens, call.room, identity, "Customer"), "room": call.room,
                "identity": identity}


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
            route = {"/api/calls": api.seller, "/api/join": api.customer}.get(urlsplit(self.path).path)
            if route is None:
                return self.send_json(404, {"error": "not found"})
            try:
                length = int(self.headers.get("content-length") or 0)
                if not 0 < length <= 4096:
                    raise Refused(400, "Send a JSON body")
                self.send_json(200, route(json_body(self.rfile.read(length))))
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
            pass  # tokens travel in bodies, never in URLs; keep the console for the coaches

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[coach.Config] = None
    problem: Optional[str] = None
    try:
        config = coach.Config.from_env(env)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    calls = None
    if config is not None:
        calls = Calls(asyncio.get_running_loop(), config, int(env.get("MAX_CALLS") or 4), env.get("ROOM_PREFIX") or ROOM_PREFIX)
    httpd = ThreadingHTTPServer(("", port), make_handler(API(env.get("SELLER_PASSCODE", ""), config, problem, calls)))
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
    coach.load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
