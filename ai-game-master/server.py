"""Serves the table page, signs connection tokens, and sends a game master to
each new table.

    python server.py

POST /api/token checks ROOM_PASSCODE and the player's name; without a table it
picks a new room and starts a game master there, with a table it seats the
player at that table (at most PLAYERS). GET /healthz answers 200 while the process runs, also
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

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
ROOM_PREFIX = "table-"
PLAYERS = 4  # per table, besides the game master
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


def mint_player_token(tokens: AccessToken, room: str, identity: str, name: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,  # the game master calls players by this name
        ttl=600,  # seconds to join; people already at the table stay connected
        max_resolution="audio",  # the same voice-only room as the game master
        # Written out: a token without grants allows everything. Players
        # receive messages but cannot send any, so every roll comes from the game master.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )


def check_name(given: object) -> str:
    name = given.strip() if isinstance(given, str) else ""
    if not NAME.match(name):
        raise Refused(400, "Pick a name of 1 to 24 letters")
    return name


class Tables:
    """One game master per table, at most MAX_CONVERSATIONS tables at a time.
    Lives on the event loop of the main thread; the HTTP threads call open(),
    sit() and seated()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: agent.Config, limit: int, prefix: str = ROOM_PREFIX) -> None:
        self.loop, self.config, self.limit, self.prefix = loop, config, limit, prefix
        self.tasks: Dict[str, "asyncio.Future[None]"] = {}
        self.players: Dict[str, Dict[str, str]] = {}  # room -> identity -> name
        self._lock = threading.Lock()

    def _active(self, room: str) -> bool:
        task = self.tasks.get(room)
        return task is not None and not task.done()

    def open(self) -> str:
        with self._lock:
            for room in [r for r, t in self.tasks.items() if t.done()]:
                del self.tasks[room]
                self.players.pop(room, None)
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Every game master is busy. Try again in a minute.")
            room = self.prefix + secrets.token_hex(4)
            self.players[room] = {}
            self.tasks[room] = asyncio.run_coroutine_threadsafe(self._run(room), self.loop)
            return room

    def sit(self, room: str, name: str) -> str:
        """A seat at the table for a new player; returns the identity."""
        with self._lock:
            seats = self.players.get(room)
            if seats is None or not self._active(room):
                raise Refused(404, "There is no such table")
            if len(seats) >= PLAYERS:
                raise Refused(409, "This table is full")
            identity = "player-" + secrets.token_hex(3)
            seats[identity] = name
            return identity

    def seated(self, room: str, identity: str) -> Optional[str]:
        """The name of a player at a table that is going on."""
        with self._lock:
            return self.players.get(room, {}).get(identity) if self._active(room) else None

    async def _run(self, room: str) -> None:
        try:
            await agent.run(room, self.config)
        except Exception as e:
            log.error("the game master could not stay in %s: %s", room, e)


def token_response(body: Dict[str, object], passcode: str, config: Optional[agent.Config],
                   problem: Optional[str], tables: Optional[Tables]) -> Dict[str, object]:
    check_passcode(body.get("passcode"), passcode)
    if config is None or tables is None:
        raise Refused(503, problem or "not configured")
    tokens = AccessToken(config.api_secret)
    table, identity = body.get("table"), body.get("identity")
    if identity is not None:
        # A new token for a player at a table (the SDK asks when it reconnects).
        name = tables.seated(table, identity) if isinstance(table, str) and isinstance(identity, str) else None
        if name is None:
            raise Refused(404, "This game has ended")
        return {"token": mint_player_token(tokens, table, identity, name)}
    name = check_name(body.get("name"))
    if table is None or table == "":
        table = tables.open()
    elif not isinstance(table, str):
        raise Refused(400, "Send the table code as text")
    identity = tables.sit(table.strip(), name)
    return {"token": mint_player_token(tokens, table.strip(), identity, name), "table": table.strip(),
            "identity": identity, "agent": agent.IDENTITY}


def make_handler(passcode: str, config: Optional[agent.Config], problem: Optional[str],
                 tables: Optional[Tables]) -> type:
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
                self.send_json(200, token_response(body, passcode, config, problem, tables))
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
    tables = None
    if config is not None:
        tables = Tables(asyncio.get_running_loop(), config, int(env.get("MAX_CONVERSATIONS") or 4),
                        env.get("ROOM_PREFIX") or ROOM_PREFIX)
    handler = make_handler(env.get("ROOM_PASSCODE", ""), config, problem, tables)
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
