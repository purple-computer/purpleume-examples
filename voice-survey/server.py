"""Serves the respondent page, signs respondent tokens and starts one survey
agent per respondent.

    python server.py

POST /api/start            -> a room, a respondent token and a seat; starts the agent
POST /api/token  {"seat"}  -> a fresh token for the same respondent (the SDK's getToken)
GET  /results.csv          -> every response, with Basic auth and RESULTS_PASSCODE
GET  /healthz              -> 200

The agents run in this process: run one instance, or give each its own SURVEY_DB.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import agent
import results
from survey import Store, Survey

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("public/style.css", "text/css; charset=utf-8"),
}
SEAT_LIFE = 3600  # seconds a seat can get fresh tokens


class Seats:
    """A seat is "<response id>.<room>.<identity>.<expiry>.<signature>", signed
    with a key of this process, so /api/token mints only for a seat it gave out."""

    def __init__(self, key: Optional[bytes] = None, clock=time.time) -> None:
        self.key, self.clock = key or secrets.token_bytes(32), clock

    def _sign(self, body: str) -> str:
        mac = hmac.new(self.key, body.encode(), hashlib.sha256).digest()
        return base64.urlsafe_b64encode(mac).decode().rstrip("=")

    def issue(self, response_id: str, room: str, identity: str) -> str:
        body = "%s.%s.%s.%d" % (response_id, room, identity, self.clock() + SEAT_LIFE)
        return body + "." + self._sign(body)

    def read(self, seat: object) -> Optional[Tuple[str, str, str]]:
        """(response id, room, identity), or None for a seat that is forged or old."""
        if not isinstance(seat, str) or len(seat) > 300:
            return None
        body, _, sig = seat.rpartition(".")
        parts = body.split(".")
        if len(parts) != 4 or not hmac.compare_digest(sig, self._sign(body)):
            return None
        try:
            if int(parts[3]) < self.clock():
                return None
        except ValueError:
            return None
        return parts[0], parts[1], parts[2]


def mint_respondent_token(tokens: AccessToken, room: str, identity: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name="Respondent",
        ttl=600,  # seconds to join; /api/token gives a new one for a reconnect
        max_resolution="audio",  # no video in this room
        # Written out: a token without grants allows everything. The page
        # sends its microphone, hears the agent and sends typed replies.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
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


class Agents:
    """Starts agent.run on the event loop of the main thread, at most ``limit`` at once."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: agent.Config, survey: Survey, store: Store, limit: int) -> None:
        self.loop, self.config, self.survey, self.store, self.limit = loop, config, survey, store, limit
        self.lock = threading.Lock()
        self.running = 0
        self.tasks: "set[asyncio.Task[None]]" = set()

    def start(self, response_id: str, room: str, respondent: str) -> bool:
        with self.lock:
            if self.running >= self.limit:
                return False
            self.running += 1
        self.store.start(response_id, self.survey.id, room)
        self.loop.call_soon_threadsafe(self._start, response_id, room, respondent)
        return True

    def _start(self, response_id: str, room: str, respondent: str) -> None:
        task = self.loop.create_task(self._run(response_id, room, respondent))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def _run(self, response_id: str, room: str, respondent: str) -> None:
        try:
            status = await agent.run(room, respondent, response_id, self.config, self.survey, self.store)
            log.info("response %s: %s", response_id, status)
        except Exception as e:
            self.store.finish(response_id, "partial")
            log.error("the agent of %s stopped: %s", room, e)
        finally:
            with self.lock:
                self.running -= 1


def make_handler(tokens: AccessToken, seats: Seats, agents: Optional[Agents], store: Store, survey: Survey,
                 limit: RateLimit, room_prefix: str, passcode: str, trust_proxy: bool) -> type:
    class Handler(BaseHTTPRequestHandler):
        def client_ip(self) -> str:
            if trust_proxy and self.headers.get("x-forwarded-for"):
                return self.headers["x-forwarded-for"].split(",")[0].strip()
            return self.client_address[0]

        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/healthz":
                return self.send_body(200, b"ok", "text/plain")
            if path == "/results.csv":
                return self.results()
            file = FILES.get(path)
            if file is None:
                return self.send_json(404, {"error": "not found"})
            self.send_body(200, (HERE / file[0]).read_bytes(), file[1])

        def results(self) -> None:
            if not passcode:
                return self.send_json(404, {"error": "set RESULTS_PASSCODE to download the results"})
            if not limit.allow(self.client_ip()):
                return self.send_json(429, {"error": "too many requests, slow down"})
            given = self.headers.get("authorization") or ""
            try:
                password = base64.b64decode(given[6:]).decode().partition(":")[2] if given.startswith("Basic ") else ""
            except ValueError:
                password = ""
            if not hmac.compare_digest(password.encode(), passcode.encode()):
                return self.send_body(401, b"passcode needed", "text/plain", {"www-authenticate": 'Basic realm="results"'})
            data = results.to_csv(survey, store.rows(survey)).encode("utf-8")
            self.send_body(200, data, "text/csv; charset=utf-8", {"content-disposition": 'attachment; filename="%s.csv"' % survey.id, "cache-control": "no-store"})

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            if path not in ("/api/start", "/api/token"):
                return self.send_json(404, {"error": "not found"})
            if not limit.allow(self.client_ip()):
                return self.send_json(429, {"error": "too many requests, slow down"})
            length = int(self.headers.get("content-length") or 0)
            if length > 4096:
                return self.send_json(413, {"error": "body too large"})
            try:
                body = json.loads(self.rfile.read(length) or b"null")
            except ValueError:
                body = None
            if path == "/api/token":
                seat = seats.read(body.get("seat") if isinstance(body, dict) else None)
                if seat is None:
                    return self.send_json(403, {"error": "unknown or expired seat"})
                return self.send_json(200, {"token": mint_respondent_token(tokens, seat[1], seat[2])})
            response_id = secrets.token_hex(8)
            room = "%s-%s" % (room_prefix, response_id)
            identity = "respondent-" + secrets.token_hex(4)
            if agents is None or not agents.start(response_id, room, identity):
                return self.send_json(503, {"error": "all survey agents are busy, try again in a minute"})
            self.send_json(200, {
                "room": room,
                "identity": identity,
                "agent": agent.IDENTITY,
                "title": survey.title,
                "questions": len(survey.questions),
                "voice": agents.config.speech is not None,
                "token": mint_respondent_token(tokens, room, identity),
                "seat": seats.issue(response_id, room, identity),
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
            pass  # keep the console for the agents

    return Handler


async def serve(config: agent.Config, survey: Survey, port: int, env: Dict[str, str]) -> None:
    store = Store(config.db_file)
    agents = Agents(asyncio.get_running_loop(), config, survey, store, int(env.get("MAX_AGENTS") or 10))
    handler = make_handler(
        AccessToken(config.api_secret), Seats(), agents, store, survey, RateLimit(30),
        env.get("ROOM_PREFIX") or "survey", env.get("RESULTS_PASSCODE") or "", env.get("TRUST_PROXY") == "1",
    )
    httpd = ThreadingHTTPServer(("0.0.0.0", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d (%s mode)" % (port, "voice" if config.speech else "typed"), flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()
        for task in list(agents.tasks):
            task.cancel()
        await asyncio.gather(*agents.tasks, return_exceptions=True)
        store.close()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    os.chdir(HERE)
    agent.load_env_file()
    env = dict(os.environ)
    port = int(env.get("PORT") or 3000)
    try:
        config = agent.Config.from_env(env)
        survey = Survey.load(config.survey_file)
        int(env.get("MAX_AGENTS") or 10)
    except (ValueError, OSError) as e:
        # /healthz still answers, so a container shows the message in its log
        # instead of restarting in a loop.
        print(e, file=sys.stderr, flush=True)
        serve_health_only(port)
        return
    try:
        asyncio.run(serve(config, survey, port, env))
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
