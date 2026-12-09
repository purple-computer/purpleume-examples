"""Serves the customer's page and the staff console, signs connection tokens,
starts an AI agent in each support call, and keeps the queue of calls that
need a person.

    python server.py

POST /api/call (ROOM_PASSCODE) picks a room for a support call and starts
the AI agent there. When the agent escalates, the call joins the queue with
the transcript and a summary. The staff console (STAFF_PASSCODE) lists the
queue, and Take mints a staff token for that same room. GET /healthz answers
200 while the process runs, also when a setting is missing.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import support_agent
from voice import load_env_file

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent

FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/staff": ("public/staff.html", "text/html; charset=utf-8"),
    "/staff.js": ("public/staff.js", "text/javascript; charset=utf-8"),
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


def mint_customer_token(tokens: AccessToken, room: str, identity: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        ttl=600,  # seconds to join; the SDK asks for a new token when it reconnects
        max_resolution="audio",  # a voice call, like the AI agent's
        # Written out: a token without grants allows everything. The customer
        # speaks, listens, and may send "Talk to a person" to the AI agent.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


def mint_staff_token(tokens: AccessToken, room: str, identity: str, name: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,
        ttl=600,
        max_resolution="audio",
        # The staff member speaks and listens, and reads the AI's captions.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )


class Desk:
    """Support calls and the staff queue. The AI agents live on the event
    loop of the main thread; the HTTP threads and escalate() share the state
    under a lock."""

    def __init__(self, loop: Optional[asyncio.AbstractEventLoop], config: support_agent.Config, limit: int,
                 prefix: str, tickets: Optional[Path]) -> None:
        self.loop, self.config, self.limit, self.prefix, self.tickets = loop, config, limit, prefix, tickets
        self.tokens = AccessToken(config.api_secret)
        self.calls: Dict[str, Tuple[str, "asyncio.Future[None]"]] = {}  # room -> (customer, AI agent)
        self.queue: Dict[str, Dict[str, object]] = {}  # room -> what the staff console shows
        self._lock = threading.Lock()

    def start(self) -> Tuple[str, str]:
        with self._lock:
            for room in [r for r, (_, t) in self.calls.items() if t.done()]:
                del self.calls[room]
                self.queue.pop(room, None)
            if len(self.calls) >= self.limit:
                raise Refused(503, "Every line is busy. Try again in a minute.")
            room, customer = self.prefix + secrets.token_hex(4), "customer-" + secrets.token_hex(3)
            assert self.loop is not None
            self.calls[room] = (customer, asyncio.run_coroutine_threadsafe(self._run(room, customer), self.loop))
            return room, customer

    async def _run(self, room: str, customer: str) -> None:
        try:
            await support_agent.run(room, self.config, customer, self.escalate, self.tickets)
        except Exception as e:
            log.error("the AI agent could not stay in %s: %s", room, e)

    def escalate(self, e: support_agent.Escalation) -> None:
        with self._lock:
            self.queue[e.room] = {"room": e.room, "customer": e.customer, "reason": e.reason, "summary": e.summary,
                                  "transcript": e.transcript, "since": time.time(), "taken_by": None}

    def customer_token(self, room: str, identity: str) -> str:
        """A new token for the customer of a call that is going on (the SDK asks when it reconnects)."""
        with self._lock:
            entry = self.calls.get(room)
            if entry is None or entry[0] != identity or entry[1].done():
                raise Refused(404, "This call has ended")
        return mint_customer_token(self.tokens, room, identity)

    def waiting(self) -> List[Dict[str, object]]:
        with self._lock:
            return [dict(q) for q in self.queue.values()]

    def take(self, room: str, name: str) -> Dict[str, object]:
        """A staff token for the room of an escalated call, once."""
        identity = support_agent.STAFF + secrets.token_hex(3)
        with self._lock:
            entry = self.queue.get(room)
            if entry is None:
                raise Refused(404, "No such call in the queue")
            if entry["taken_by"] is not None:
                raise Refused(409, "Somebody has taken it")
            entry["taken_by"] = name
            customer = str(entry["customer"])
        return {"token": mint_staff_token(self.tokens, room, identity, name), "room": room, "identity": identity,
                "customer": customer, "agent": support_agent.IDENTITY}


class App:
    def __init__(self, env: Dict[str, str], desk: Optional[Desk], problem: Optional[str]) -> None:
        self.customer_passcode = env.get("ROOM_PASSCODE", "")
        self.staff_passcode = env.get("STAFF_PASSCODE", "")
        self.desk, self.problem = desk, problem

    def _desk(self) -> Desk:
        if self.desk is None:
            raise Refused(503, self.problem or "not configured")
        return self.desk

    def call(self, body: Dict[str, object]) -> Dict[str, object]:
        check_passcode(body.get("passcode"), self.customer_passcode, "ROOM_PASSCODE")
        desk = self._desk()
        room, identity = body.get("room"), body.get("identity")
        if room is not None:
            if not isinstance(room, str) or not isinstance(identity, str):
                raise Refused(400, "room and identity are text")
            return {"token": desk.customer_token(room, identity)}
        room, customer = desk.start()
        return {"token": mint_customer_token(desk.tokens, room, customer), "room": room, "identity": customer,
                "agent": support_agent.IDENTITY}

    def queue(self, body: Dict[str, object]) -> Dict[str, object]:
        check_passcode(body.get("passcode"), self.staff_passcode, "STAFF_PASSCODE")
        return {"calls": self._desk().waiting()}

    def take(self, body: Dict[str, object]) -> Dict[str, object]:
        check_passcode(body.get("passcode"), self.staff_passcode, "STAFF_PASSCODE")
        room, name = body.get("room"), body.get("name")
        if not isinstance(room, str) or not isinstance(name, str) or not 1 <= len(name.strip()) <= 30:
            raise Refused(400, "Give the call's room and your name")
        return self._desk().take(room, name.strip())


def make_handler(app: App) -> type:
    routes = {"/api/call": app.call, "/api/staff/queue": app.queue, "/api/staff/take": app.take}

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
            route = routes.get(urlsplit(self.path).path)
            if route is None:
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
                self.send_json(200, route(body))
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
    desk: Optional[Desk] = None
    problem: Optional[str] = None
    try:
        config = support_agent.Config.from_env(env, HERE)
        desk = Desk(asyncio.get_running_loop(), config, int(env.get("MAX_CONVERSATIONS") or 4),
                    env.get("ROOM_PREFIX") or "support-", Path(env.get("TICKETS_FILE") or "tickets.jsonl"))
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    httpd = ThreadingHTTPServer(("", port), make_handler(App(env, desk, problem)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d (customers) and http://localhost:%d/staff" % (port, port), flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    os.chdir(HERE)
    load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
