"""Serves the call page, reads the documents once, signs connection tokens,
and sends an agent into each new call.

    python server.py

POST /api/token checks ROOM_PASSCODE, picks a new room and starts an agent
there. GET /healthz answers 200 while the process runs, also when a setting
is missing or the documents are still being read (the log and /api/token say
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

import agent
from knowledge import Knowledge, OpenAIStyle

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
ROOM_PREFIX = "docs-"
GUEST = re.compile(r"^guest-[0-9a-f]{6}$")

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


def mint_guest_token(tokens: AccessToken, room: str, identity: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        ttl=600,  # seconds to join; people already in the call stay connected
        max_resolution="audio",  # the same voice-only room as the agent
        # Written out: a token without grants allows everything. The page
        # receives messages but cannot send any, so every caption comes from the agent.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )


class Conversations:
    """One agent per call, at most MAX_CONVERSATIONS at a time. Lives on the
    event loop of the main thread; the HTTP threads call start() and active().
    The documents are read once, before the first call."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: agent.Config, limit: int, prefix: str = ROOM_PREFIX) -> None:
        self.loop, self.config, self.limit, self.prefix = loop, config, limit, prefix
        self.tasks: Dict[str, "asyncio.Future[None]"] = {}
        self._lock = threading.Lock()
        self.api: Optional[OpenAIStyle] = None
        self.knowledge: Optional[Knowledge] = None
        self.problem: Optional[str] = "Reading the documents. Try again in a moment."

    async def load(self) -> None:
        self.api = OpenAIStyle(self.config.rag)
        try:
            self.knowledge = await Knowledge.load(self.config.rag, self.api)
            self.problem = None
            log.info("read %d passages from %s", len(self.knowledge.passages), self.config.rag.docs_dir)
        except Exception as e:  # /api/token tells the page
            self.problem = "The documents could not be read: %s" % e
            log.error("%s", self.problem)

    def active(self, room: str) -> bool:
        with self._lock:
            task = self.tasks.get(room)
            return task is not None and not task.done()

    def start(self) -> str:
        if self.problem is not None:
            raise Refused(503, self.problem)
        with self._lock:
            for room in [r for r, t in self.tasks.items() if t.done()]:
                del self.tasks[room]
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Every agent is busy. Try again in a minute.")
            room = self.prefix + secrets.token_hex(4)
            self.tasks[room] = asyncio.run_coroutine_threadsafe(self._run(room), self.loop)
            return room

    async def _run(self, room: str) -> None:
        try:
            assert self.knowledge is not None and self.api is not None
            await agent.run(room, self.config, self.knowledge, self.api)
        except Exception as e:
            log.error("the agent could not stay in %s: %s", room, e)


def token_response(body: Dict[str, object], passcode: str, config: Optional[agent.Config],
                   problem: Optional[str], conversations: Optional[Conversations]) -> Dict[str, object]:
    check_passcode(body.get("passcode"), passcode)
    if config is None or conversations is None:
        raise Refused(503, problem or "not configured")
    tokens = AccessToken(config.api_secret)
    room, identity = body.get("room"), body.get("identity")
    if room is not None:
        # A new token for a conversation that is going on (the SDK asks when it reconnects).
        if not isinstance(room, str) or not isinstance(identity, str) or not GUEST.match(identity) or not conversations.active(room):
            raise Refused(404, "This conversation has ended")
        return {"token": mint_guest_token(tokens, room, identity)}
    identity = "guest-" + secrets.token_hex(3)
    room = conversations.start()
    return {"token": mint_guest_token(tokens, room, identity), "room": room, "identity": identity,
            "agent": agent.IDENTITY}


def make_handler(passcode: str, config: Optional[agent.Config], problem: Optional[str],
                 conversations: Optional[Conversations]) -> type:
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
                self.send_json(200, token_response(body, passcode, config, problem, conversations))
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
    conversations = None
    if config is not None:
        conversations = Conversations(asyncio.get_running_loop(), config, int(env.get("MAX_CONVERSATIONS") or 4),
                                      env.get("ROOM_PREFIX") or ROOM_PREFIX)
        loading = asyncio.create_task(conversations.load())  # /healthz answers meanwhile
    handler = make_handler(env.get("ROOM_PASSCODE", ""), config, problem, conversations)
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
