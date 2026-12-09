"""Serves the show page, signs connection tokens for the producer, the
contestants and the audience, and starts the quiz host.

    python server.py

POST /api/token checks the passcode of the role and returns a token for the
show's room (QUIZ_ROOM). POST /api/start (the producer's passcode) sends the
host into the room. GET /healthz answers 200 while the process runs, also
when a setting is missing (the log and the API say which).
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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import host
from voice import load_env_file

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent

FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("public/style.css", "text/css; charset=utf-8"),
}

# What each role may do. Written out: a token without grants allows everything.
GRANTS = {
    # On camera, and answers with messages.
    "contestant": Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=True),
    # Watches and listens; receiving messages (the cards, the scores) needs no grant.
    "audience": Grants(publish=False, subscribe=True, message=False),
    # Watches, and sends pause, skip and add time to the host.
    "producer": Grants(publish=False, subscribe=True, message=True),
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


def mint_token(tokens: AccessToken, room: str, role: str, identity: str, name: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,
        ttl=600,  # seconds to join; the SDK asks for a new token when it reconnects
        max_resolution="720p",
        grants=GRANTS[role],
    )


class Host:
    """At most one host in the show's room. Lives on the event loop of the
    main thread; the HTTP threads call start()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: host.Config, room: str, results: Path) -> None:
        self.loop, self.config, self.room, self.results = loop, config, room, results
        self.task: Optional["asyncio.Future[None]"] = None
        self._lock = threading.Lock()

    def start(self) -> bool:
        """False when the host is already on."""
        with self._lock:
            if self.task is not None and not self.task.done():
                return False
            self.task = asyncio.run_coroutine_threadsafe(self._run(), self.loop)
            return True

    async def _run(self) -> None:
        try:
            await host.run(self.room, self.config, self.results)
        except Exception as e:
            log.error("the host could not stay in %s: %s", self.room, e)


class App:
    def __init__(self, env: Dict[str, str], config: Optional[host.Config], problem: Optional[str],
                 show: Optional[Host]) -> None:
        self.passcodes = {"contestant": ("CONTESTANT_PASSCODE", env.get("CONTESTANT_PASSCODE", "")),
                          "audience": ("AUDIENCE_PASSCODE", env.get("AUDIENCE_PASSCODE", "")),
                          "producer": ("HOST_PASSCODE", env.get("HOST_PASSCODE", ""))}
        self.room = env.get("QUIZ_ROOM") or "quiz-night"
        self.config, self.problem, self.show = config, problem, show
        self.keys: Dict[str, str] = {}  # identity -> the key that renews its token
        self._lock = threading.Lock()

    def token(self, body: Dict[str, object]) -> Dict[str, object]:
        role = body.get("role")
        if role not in GRANTS:
            raise Refused(400, "role is contestant, audience or producer")
        name, expected = self.passcodes[str(role)]
        check_passcode(body.get("passcode"), expected, name)
        if self.config is None:
            raise Refused(503, self.problem or "not configured")
        display = body.get("name") if isinstance(body.get("name"), str) else ""
        display = display.strip()[:30]
        if role == "contestant" and not display:
            raise Refused(400, "Type your name")
        identity, key = body.get("identity"), body.get("key")
        if identity is not None:
            # A new token for the same person (the SDK asks when it reconnects). The
            # passcode is shared, so the key given with the first token proves who it is.
            with self._lock:
                known = self.keys.get(identity) if isinstance(identity, str) else None
            if known is None or not isinstance(key, str) or not hmac.compare_digest(known, key):
                raise Refused(403, "Join again")
        else:
            identity = {"contestant": "contestant-", "audience": "viewer-", "producer": "producer"}[str(role)]
            identity += secrets.token_hex(3) if role != "producer" else ""
            key = secrets.token_urlsafe(16)
            with self._lock:
                self.keys[identity] = key
        token = mint_token(AccessToken(self.config.api_secret), self.room, str(role), identity,
                           display or ("Producer" if role == "producer" else "Viewer"))
        return {"token": token, "room": self.room, "identity": identity, "key": key, "role": role, "host": host.IDENTITY}

    def start(self, body: Dict[str, object]) -> Dict[str, object]:
        name, expected = self.passcodes["producer"]
        check_passcode(body.get("passcode"), expected, name)
        if self.show is None:
            raise Refused(503, self.problem or "not configured")
        return {"started": self.show.start()}


def make_handler(app: App) -> type:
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
            route = {"/api/token": app.token, "/api/start": app.start}.get(urlsplit(self.path).path)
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
            pass  # tokens travel in bodies, never in URLs; keep the console for the host

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[host.Config] = None
    problem: Optional[str] = None
    try:
        config = host.Config.from_env(env, HERE)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    app = App(env, config, problem, None)
    if config is not None:
        app.show = Host(asyncio.get_running_loop(), config, app.room, Path(env.get("QUIZ_RESULTS_FILE") or "results.jsonl"))
    httpd = ThreadingHTTPServer(("", port), make_handler(app))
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
    load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
