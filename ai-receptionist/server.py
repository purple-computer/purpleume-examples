"""Serves the caller's page and the staff console, signs connection tokens,
starts a receptionist in each caller's lobby, and decides where calls go.

    python server.py

POST /api/call (ROOM_PASSCODE) picks a lobby room for a caller and starts a
receptionist there. When the receptionist asks to route the call, route()
checks which teams are open (TEAM_HOURS), mints the caller's token for that
team's room and puts the call in the staff queue. The staff console
(STAFF_PASSCODE) lists the queue and picks up calls. GET /healthz answers
200 while the process runs, also when a setting is missing.
"""

from __future__ import annotations

import asyncio
import datetime
import hashlib
import hmac
import json
import logging
import os
import secrets
import threading
import time
from dataclasses import asdict, dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import receptionist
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


def parse_hours(value: str) -> Dict[str, Tuple[int, int]]:
    """"sales:9-17,support:0-24" -> {"sales": (9, 17), ...}: open from the first
    hour (UTC) up to the second."""
    hours: Dict[str, Tuple[int, int]] = {}
    for item in value.split(","):
        team, sep, span = item.strip().partition(":")
        start, dash, end = span.partition("-")
        try:
            begin, until = int(start), int(end)
        except ValueError:
            begin, until = -1, -1
        if not sep or not dash or team not in receptionist.TEAMS or not 0 <= begin < until <= 24:
            raise ValueError("TEAM_HOURS is a list like sales:9-17,support:0-24,billing:9-17 (hours in UTC)")
        hours[team] = (begin, until)
    return hours


def open_teams(hours: Dict[str, Tuple[int, int]], now: datetime.datetime) -> List[str]:
    return [team for team in receptionist.TEAMS if team in hours and hours[team][0] <= now.hour < hours[team][1]]


def mint_call_token(tokens: AccessToken, room: str, identity: str, name: Optional[str] = None) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,
        ttl=600,  # seconds to join; the SDK asks for a new token when it reconnects
        max_resolution="audio",  # voice calls: participant minutes at a lower price
        # Written out: a token without grants allows everything. Callers and
        # staff speak and listen; only the receptionist sends messages.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )


@dataclass
class Call:
    id: str
    team: str
    room: str
    caller: str
    reason: str
    since: float
    picked_by: Optional[str] = None


class Desk:
    """Lobbies, routing and the staff queue. The receptionists live on the
    event loop of the main thread; the HTTP threads and route() share the
    state under a lock."""

    def __init__(self, loop: Optional[asyncio.AbstractEventLoop], config: receptionist.Config, hours: Dict[str, Tuple[int, int]],
                 limit: int, prefix: str, clock: Callable[[], datetime.datetime] = lambda: datetime.datetime.now(datetime.timezone.utc)) -> None:
        self.loop, self.config, self.hours, self.limit, self.prefix, self.clock = loop, config, hours, limit, prefix, clock
        self.tokens = AccessToken(config.api_secret)
        self.lobbies: Dict[str, Tuple[str, "asyncio.Future[None]"]] = {}  # lobby room -> (caller, receptionist)
        self.calls: List[Call] = []
        self.messages: List[Dict[str, object]] = []
        self._lock = threading.Lock()

    def start(self) -> Tuple[str, str]:
        with self._lock:
            for room in [r for r, (_, t) in self.lobbies.items() if t.done()]:
                del self.lobbies[room]
            if len(self.lobbies) >= self.limit:
                raise Refused(503, "Every line is busy. Try again in a minute.")
            room, caller = self.prefix + "lobby-" + secrets.token_hex(4), "caller-" + secrets.token_hex(3)
            router: receptionist.Router = lambda team, reason: self.route(caller, team, reason)
            assert self.loop is not None
            self.lobbies[room] = (caller, asyncio.run_coroutine_threadsafe(self._run(room, caller, router), self.loop))
            return room, caller

    async def _run(self, room: str, caller: str, router: receptionist.Router) -> None:
        try:
            await receptionist.run(room, self.config, caller, router)
        except Exception as e:
            log.error("the receptionist could not stay in %s: %s", room, e)

    def route(self, caller: str, team: str, reason: str) -> Optional[receptionist.Route]:
        """The server's decision. The model proposes; a closed team, or "human",
        goes to the first team that is open now; with none open, the caller
        gets the message form."""
        teams = open_teams(self.hours, self.clock())
        if team not in teams:
            team = teams[0] if teams else ""
        if not team:
            return None
        room = "%s%s-%s" % (self.prefix, team, secrets.token_hex(4))
        with self._lock:
            self.calls.append(Call(secrets.token_hex(6), team, room, caller, reason, time.time()))
        return receptionist.Route(team, room, mint_call_token(self.tokens, room, caller))

    def caller_token(self, room: str, identity: str) -> str:
        """A new token for a caller who is in a lobby or was routed (the SDK asks when it reconnects)."""
        with self._lock:
            known = any(r == room and c == identity and not t.done() for r, (c, t) in self.lobbies.items()) or any(
                c.room == room and c.caller == identity for c in self.calls)
        if not known:
            raise Refused(404, "This call has ended")
        return mint_call_token(self.tokens, room, identity)

    def leave_message(self, identity: str, text: str) -> None:
        with self._lock:
            if not any(c == identity for c, _ in self.lobbies.values()):
                raise Refused(404, "Call first")
            self.messages.append({"caller": identity, "text": text, "since": time.time()})
            del self.messages[:-100]

    def queue(self) -> Dict[str, object]:
        with self._lock:
            return {"calls": [asdict(c) for c in self.calls[-50:]], "messages": list(self.messages),
                    "open": open_teams(self.hours, self.clock())}

    def pick_up(self, call_id: str, name: str) -> Dict[str, object]:
        identity = "staff-" + secrets.token_hex(3)
        with self._lock:
            call = next((c for c in self.calls if c.id == call_id), None)
            if call is None:
                raise Refused(404, "No such call")
            if call.picked_by is not None:
                raise Refused(409, "Somebody has picked it up")
            call.picked_by = name
        return {"token": mint_call_token(self.tokens, call.room, identity, name), "room": call.room,
                "identity": identity, "caller": call.caller}


class App:
    def __init__(self, env: Dict[str, str], desk: Optional[Desk], problem: Optional[str]) -> None:
        self.caller_passcode = env.get("ROOM_PASSCODE", "")
        self.staff_passcode = env.get("STAFF_PASSCODE", "")
        self.desk, self.problem = desk, problem

    def _desk(self) -> Desk:
        if self.desk is None:
            raise Refused(503, self.problem or "not configured")
        return self.desk

    def call(self, body: Dict[str, object]) -> Dict[str, object]:
        check_passcode(body.get("passcode"), self.caller_passcode, "ROOM_PASSCODE")
        desk = self._desk()
        room, identity = body.get("room"), body.get("identity")
        if room is not None:
            if not isinstance(room, str) or not isinstance(identity, str):
                raise Refused(400, "room and identity are text")
            return {"token": desk.caller_token(room, identity)}
        room, caller = desk.start()
        return {"token": mint_call_token(desk.tokens, room, caller), "room": room, "identity": caller,
                "receptionist": receptionist.IDENTITY}

    def message(self, body: Dict[str, object]) -> Dict[str, object]:
        check_passcode(body.get("passcode"), self.caller_passcode, "ROOM_PASSCODE")
        text, identity = body.get("text"), body.get("identity")
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 1000 or not isinstance(identity, str):
            raise Refused(400, "Write a message of up to 1000 characters")
        self._desk().leave_message(identity, text.strip())
        return {"ok": True}

    def queue(self, body: Dict[str, object]) -> Dict[str, object]:
        check_passcode(body.get("passcode"), self.staff_passcode, "STAFF_PASSCODE")
        return self._desk().queue()

    def pick_up(self, body: Dict[str, object]) -> Dict[str, object]:
        check_passcode(body.get("passcode"), self.staff_passcode, "STAFF_PASSCODE")
        call_id, name = body.get("id"), body.get("name")
        if not isinstance(call_id, str) or not isinstance(name, str) or not 1 <= len(name.strip()) <= 30:
            raise Refused(400, "Give the call's id and your name")
        return self._desk().pick_up(call_id, name.strip())


def make_handler(app: App) -> type:
    routes = {"/api/call": app.call, "/api/message": app.message, "/api/staff/queue": app.queue,
              "/api/staff/pickup": app.pick_up}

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
            pass  # tokens travel in bodies, never in URLs; keep the console for the receptionists

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    desk: Optional[Desk] = None
    problem: Optional[str] = None
    try:
        config = receptionist.Config.from_env(env)
        hours = parse_hours(env.get("TEAM_HOURS") or "sales:0-24,support:0-24,billing:0-24")
        desk = Desk(asyncio.get_running_loop(), config, hours, int(env.get("MAX_CONVERSATIONS") or 4),
                    env.get("ROOM_PREFIX") or "")
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    httpd = ThreadingHTTPServer(("", port), make_handler(App(env, desk, problem)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d (callers) and http://localhost:%d/staff" % (port, port), flush=True)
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
