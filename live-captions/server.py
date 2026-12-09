"""Starts a captioner in a room when it starts, or when you ask for one.

    python server.py

POST /webhooks/purpleume   room.started: a captioner joins rooms whose name
                           starts with CAPTION_ROOM_PREFIX; room.finished:
                           it leaves. The signature is checked on the raw body.
POST /api/captions         {"room": "..."} with Authorization: Bearer
                           HOST_PASSCODE: captions in a room now.
POST /api/captions/stop    {"room": "..."}: the captioner leaves.
GET  /api/captions         the rooms with a captioner.
GET  /healthz              200 while the process runs, also when a setting
                           is missing (the log and the API say which).
"""

from __future__ import annotations

import asyncio
import collections
import hashlib
import hmac
import json
import logging
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Deque, Dict, Optional, Set, Tuple
from urllib.parse import urlsplit

from purpleume import WebhookSignatureError, verify_webhook_request

import captioner

log = logging.getLogger("server")

ROOM = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")


class Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def check_bearer(header: Optional[str], passcode: str) -> None:
    """HOST_PASSCODE stands in for your own sign-in or service credentials."""
    if len(passcode) < 12:
        raise Refused(503, "Set HOST_PASSCODE to 12 or more characters")
    given = header[7:] if header and header.startswith("Bearer ") else ""
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(passcode.encode()).digest()):
        raise Refused(401, "Send Authorization: Bearer <HOST_PASSCODE>")


class Captioners:
    """One captioner per room, at most MAX_ROOMS at a time. Lives on the
    event loop of the main thread; the HTTP threads call start() and stop()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: captioner.Config, limit: int) -> None:
        self.loop, self.config, self.limit = loop, config, limit
        self.tasks: Dict[str, Tuple["asyncio.Future[None]", asyncio.Event]] = {}
        self._lock = threading.Lock()

    def rooms(self) -> list:
        with self._lock:
            return sorted(r for r, (t, _) in self.tasks.items() if not t.done())

    def start(self, room: str) -> bool:
        """False when a captioner is in the room already."""
        with self._lock:
            for name in [r for r, (t, _) in self.tasks.items() if t.done()]:
                del self.tasks[name]
            if room in self.tasks:
                return False
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Captions are on in MAX_ROOMS rooms already. Try again later.")
            stop = asyncio.Event()
            self.tasks[room] = (asyncio.run_coroutine_threadsafe(self._run(room, stop), self.loop), stop)
            return True

    def stop(self, room: str) -> bool:
        with self._lock:
            entry = self.tasks.get(room)
        if entry is None or entry[0].done():
            return False
        self.loop.call_soon_threadsafe(entry[1].set)
        return True

    async def _run(self, room: str, stop: asyncio.Event) -> None:
        try:
            await captioner.run(room, self.config, stop=stop)
        except Exception as e:
            log.error("the captioner could not stay in %s: %s", room, e)


class Webhooks:
    """room.started and room.finished, each event once (deliveries are retried)."""

    def __init__(self, secret: str, prefix: str, captioners: Optional[Captioners]) -> None:
        self.secret, self.prefix, self.captioners = secret, prefix, captioners
        self._seen: Deque[str] = collections.deque(maxlen=1000)
        self._seen_set: Set[str] = set()
        self._lock = threading.Lock()

    def first_time(self, event_id: str) -> bool:
        with self._lock:
            if event_id in self._seen_set:
                return False
            if len(self._seen) == self._seen.maxlen:
                self._seen_set.discard(self._seen[0])
            self._seen.append(event_id)
            self._seen_set.add(event_id)
            return True

    def handle(self, raw: bytes, headers: object) -> Dict[str, object]:
        if not self.secret:
            raise Refused(503, "Set PURPLEUME_WEBHOOK_SECRET")
        try:
            event = verify_webhook_request(raw, headers, self.secret)  # type: ignore[arg-type]
        except WebhookSignatureError as e:
            raise Refused(400, "bad signature (%s)" % e.reason) from None
        if not self.first_time(event.id):
            return {"ok": True, "duplicate": True}
        room = getattr(getattr(event.data, "room", None), "name", None)
        if not isinstance(room, str) or not room.startswith(self.prefix) or self.captioners is None:
            return {"ok": True}
        if event.type == "room.started":
            log.info("room.started %s: starting a captioner", room)
            self.captioners.start(room)
        elif event.type == "room.finished":
            self.captioners.stop(room)
        return {"ok": True}


def make_handler(passcode: str, problem: Optional[str], captioners: Optional[Captioners],
                 webhooks: Webhooks) -> type:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/healthz":
                return self.send_json(200, {"ok": True})
            if path != "/api/captions":
                return self.send_json(404, {"error": "not found"})
            try:
                check_bearer(self.headers.get("authorization"), passcode)
                self.send_json(200, {"rooms": captioners.rooms() if captioners else []})
            except Refused as e:
                self.send_json(e.status, {"error": str(e)})

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            try:
                length = int(self.headers.get("content-length") or 0)
                if not 0 < length <= 65536:
                    raise Refused(400, "Send a body")
                raw = self.rfile.read(length)
                if path == "/webhooks/purpleume":
                    return self.send_json(200, webhooks.handle(raw, self.headers))
                if path not in ("/api/captions", "/api/captions/stop"):
                    raise Refused(404, "not found")
                check_bearer(self.headers.get("authorization"), passcode)
                if captioners is None:
                    raise Refused(503, problem or "not configured")
                try:
                    body = json.loads(raw)
                except ValueError:
                    raise Refused(400, "Send a JSON body") from None
                room = body.get("room") if isinstance(body, dict) else None
                if not isinstance(room, str) or not ROOM.match(room):
                    raise Refused(400, "Send {\"room\": \"<room name>\"}")
                if path == "/api/captions":
                    started = captioners.start(room)
                    self.send_json(202 if started else 200, {"room": room, "identity": captioner.IDENTITY, "started": started})
                else:
                    self.send_json(200, {"room": room, "stopping": captioners.stop(room)})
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
            pass  # keep the console for the captioners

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
        captioners = Captioners(asyncio.get_running_loop(), config, int(env.get("MAX_ROOMS") or 10))
    webhooks = Webhooks(env.get("PURPLEUME_WEBHOOK_SECRET", ""), env.get("CAPTION_ROOM_PREFIX", ""), captioners)
    httpd = ThreadingHTTPServer(("", port), make_handler(env.get("HOST_PASSCODE", ""), problem, captioners, webhooks))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Listening on http://localhost:%d" % port, flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    captioner.load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 8080)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
