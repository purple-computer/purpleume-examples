"""Serves the random chat page, pairs visitors, signs their tokens, and sends
an icebreaker into each pair's room.

    python server.py

POST /api/match  {"name", "interests"}   -> a ticket; waits for a partner
POST /api/poll   {"ticket"}              -> waiting, or the room and a token; also the
                                            fresh token for the same seat when the SDK reconnects
GET  /healthz                            -> 200

The queue lives in this process: run one instance.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import sys
import threading
import time
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import icebreaker
import prompts

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("public/style.css", "text/css; charset=utf-8"),
}
INTERESTS = tuple(prompts.PROMPTS)
NAME_MAX = 40
TICKET_IDLE = 30.0  # seconds without a poll before a waiting ticket is dropped
TICKET_LIFE = 3 * 3600.0  # seconds a matched ticket can get fresh tokens


@dataclass
class Ticket:
    secret: str
    name: str
    interests: List[str]
    identity: str
    seen: float
    room: Optional[str] = None
    partner: Optional[str] = None  # the partner's name, for the page
    created: float = field(default_factory=time.monotonic)


class Matcher:
    """A first-come, first-served queue of two. Thread-safe."""

    def __init__(self, room_prefix: str = "pair", clock=time.monotonic) -> None:
        self.room_prefix, self.clock = room_prefix, clock
        self.lock = threading.Lock()
        self.tickets: Dict[str, Ticket] = {}
        self.waiting: Optional[str] = None

    def join(self, name: str, interests: List[str]) -> Tuple[Ticket, Optional[Tuple[str, List[str]]]]:
        """Adds a visitor. Returns the ticket, and (room, shared interests) when
        this visitor completed a pair."""
        with self.lock:
            self._sweep()
            t = Ticket(secrets.token_urlsafe(24), name, interests, "guest-" + secrets.token_hex(4), self.clock())
            self.tickets[t.secret] = t
            other = self.tickets.get(self.waiting) if self.waiting else None
            if other is None:
                self.waiting = t.secret
                return t, None
            self.waiting = None
            room = "%s-%s" % (self.room_prefix, secrets.token_hex(6))
            t.room = other.room = room
            t.partner, other.partner = other.name, t.name
            shared = [i for i in other.interests if i in interests] or sorted(set(other.interests + interests))
            return t, (room, shared)

    def get(self, secret: str) -> Optional[Ticket]:
        with self.lock:
            t = self.tickets.get(secret) if isinstance(secret, str) else None
            if t is not None:
                t.seen = self.clock()
            return t

    def _sweep(self) -> None:
        now = self.clock()
        for s, t in list(self.tickets.items()):
            if (t.room is None and now - t.seen > TICKET_IDLE) or now - t.created > TICKET_LIFE:
                del self.tickets[s]
                if self.waiting == s:
                    self.waiting = None


def parse_match(body: object) -> Tuple[Optional[str], List[str], Optional[str]]:
    """(name, interests, error) of a /api/match body."""
    if not isinstance(body, dict):
        return None, [], "send JSON"
    name = body.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > NAME_MAX or any(ord(c) < 32 for c in name):
        return None, [], "name: 1 to %d characters" % NAME_MAX
    raw = body.get("interests") or []
    if not isinstance(raw, list) or len(raw) > len(INTERESTS) or any(i not in INTERESTS for i in raw):
        return None, [], "interests: some of " + ", ".join(INTERESTS)
    return name.strip(), list(dict.fromkeys(raw)), None


def mint_pair_token(tokens: AccessToken, ticket: Ticket) -> str:
    assert ticket.room is not None
    return tokens.mint(
        room=ticket.room,
        identity=ticket.identity,
        name=ticket.name,
        ttl=600,  # seconds to join; people already in the call stay connected
        # Written out: a token without grants allows everything. message: true
        # lets the page send Next and the thumbs to the icebreaker.
        grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=True),
    )


class RateLimit:
    """Requests per address per minute, in memory."""

    def __init__(self, limit: int, clock=time.monotonic) -> None:
        self.limit, self.clock = limit, clock
        self.lock = threading.Lock()
        self.hits: Dict[str, Tuple[int, float]] = {}

    def allow(self, key: str) -> bool:
        now = self.clock()
        with self.lock:
            if len(self.hits) > 10000:
                self.hits = {k: v for k, v in self.hits.items() if v[1] > now}
            count, until = self.hits.get(key, (0, 0.0))
            if until <= now:
                count, until = 0, now + 60
            self.hits[key] = (count + 1, until)
            return count + 1 <= self.limit


class Icebreakers:
    """Starts icebreaker.run on the event loop of the main thread."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: icebreaker.Config) -> None:
        self.loop, self.config = loop, config
        self.tasks: "set[asyncio.Task[None]]" = set()

    def start(self, room: str, interests: List[str]) -> None:
        self.loop.call_soon_threadsafe(self._start, room, interests)

    def _start(self, room: str, interests: List[str]) -> None:
        task = self.loop.create_task(self._run(room, interests))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def _run(self, room: str, interests: List[str]) -> None:
        try:
            await icebreaker.run(room, interests, self.config)
        except Exception as e:
            log.error("the icebreaker of %s stopped: %s", room, e)


def make_handler(tokens: AccessToken, matcher: Matcher, breakers: Optional[Icebreakers], limit: RateLimit, trust_proxy: bool) -> type:
    class Handler(BaseHTTPRequestHandler):
        def client_ip(self) -> str:
            if trust_proxy and self.headers.get("x-forwarded-for"):
                return self.headers["x-forwarded-for"].split(",")[0].strip()
            return self.client_address[0]

        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/healthz":
                return self.send_body(200, b"ok", "text/plain")
            file = FILES.get(path)
            if file is None:
                return self.send_json(404, {"error": "not found"})
            self.send_body(200, (HERE / file[0]).read_bytes(), file[1])

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            if path not in ("/api/match", "/api/poll"):
                return self.send_json(404, {"error": "not found"})
            # Polling once a second is 60 a minute; a little more for the rest.
            if not limit.allow(self.client_ip()):
                return self.send_json(429, {"error": "too many requests, slow down"})
            length = int(self.headers.get("content-length") or 0)
            if length > 4096:
                return self.send_json(413, {"error": "body too large"})
            try:
                body = json.loads(self.rfile.read(length) or b"null")
            except ValueError:
                body = None
            if path == "/api/match":
                name, interests, error = parse_match(body)
                if error:
                    return self.send_json(400, {"error": error})
                assert name is not None
                ticket, pair = matcher.join(name, interests)
                if pair is not None and breakers is not None:
                    breakers.start(*pair)
                return self.send_json(200, {"ticket": ticket.secret})
            ticket = matcher.get(body.get("ticket") if isinstance(body, dict) else None)
            if ticket is None:
                return self.send_json(404, {"error": "unknown or expired ticket"})
            if ticket.room is None:
                return self.send_json(200, {"status": "waiting"})
            return self.send_json(200, {
                "status": "matched",
                "room": ticket.room,
                "identity": ticket.identity,
                "partner": ticket.partner,
                "icebreaker": icebreaker.IDENTITY,
                "token": mint_pair_token(tokens, ticket),
            })

        def send_json(self, status: int, body: object) -> None:
            self.send_body(status, json.dumps(body).encode(), "application/json", {"cache-control": "no-store"})

        def send_body(self, status: int, data: bytes, kind: str, extra: Optional[Dict[str, str]] = None) -> None:
            self.send_response(status)
            self.send_header("content-type", kind)
            self.send_header("content-length", str(len(data)))
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format: str, *args: object) -> None:
            pass  # tickets travel in bodies; keep the console for the icebreakers

    return Handler


async def serve(config: icebreaker.Config, port: int, room_prefix: str, trust_proxy: bool) -> None:
    breakers = Icebreakers(asyncio.get_running_loop(), config)
    handler = make_handler(AccessToken(config.api_secret), Matcher(room_prefix), breakers, RateLimit(90), trust_proxy)
    httpd = ThreadingHTTPServer(("0.0.0.0", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d in two windows" % port, flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()
        for task in list(breakers.tasks):
            task.cancel()
        await asyncio.gather(*breakers.tasks, return_exceptions=True)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    os.chdir(HERE)
    icebreaker.load_env_file()
    port = int(os.environ.get("PORT") or 3000)
    try:
        config = icebreaker.Config.from_env(dict(os.environ))
    except ValueError as e:
        # /healthz still answers, so a container shows the message in its log
        # instead of restarting in a loop.
        print(e, file=sys.stderr, flush=True)
        serve_health_only(port)
        return
    room_prefix = os.environ.get("ROOM_PREFIX") or "pair"
    try:
        asyncio.run(serve(config, port, room_prefix, os.environ.get("TRUST_PROXY") == "1"))
    except KeyboardInterrupt:
        pass


def serve_health_only(port: int) -> None:
    class Health(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            ok = urlsplit(self.path).path == "/healthz"
            data = b"ok" if ok else b'{"error":"the server is not configured: see its log"}'
            self.send_response(200 if ok else 503)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_POST = do_GET

        def log_message(self, format: str, *args: object) -> None:
            pass

    ThreadingHTTPServer(("0.0.0.0", port), Health).serve_forever()


if __name__ == "__main__":
    main()
