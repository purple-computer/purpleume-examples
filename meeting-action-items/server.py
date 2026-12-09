"""Starts and stops the action-item listener, and serves what it writes.

    python server.py

Every /api route needs Authorization: Bearer HOST_PASSCODE.

POST /api/action-items        {"room": "..."}: the listener joins the room
POST /api/action-items/stop   {"room": "..."}: it sends the last list and leaves
GET  /api/action-items        the rooms it is in, and the meetings in ACTION_ITEMS_DIR
GET  /api/action-items/<meeting>/action-items.json, .../transcript.txt
GET  /healthz                 200 while the process runs, also when a setting is
                              missing (the log and the API say which)
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlsplit

import action_items

log = logging.getLogger("server")

ROOM = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
FILE = re.compile(r"^/api/action-items/([A-Za-z0-9_][A-Za-z0-9_.-]*)/(action-items\.json|transcript\.txt)$")
TYPES = {"action-items.json": "application/json; charset=utf-8", "transcript.txt": "text/plain; charset=utf-8"}


class Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def check_bearer(header: Optional[str], passcode: str) -> None:
    """HOST_PASSCODE stands in for your own sign-in."""
    if len(passcode) < 12:
        raise Refused(503, "Set HOST_PASSCODE to 12 or more characters")
    given = header[7:] if header and header.startswith("Bearer ") else ""
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(passcode.encode()).digest()):
        raise Refused(401, "Send Authorization: Bearer <HOST_PASSCODE>")


class Listeners:
    """One listener per room, at most MAX_ROOMS at a time. Lives on the event
    loop of the main thread; the HTTP threads call start() and stop()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: action_items.Config, limit: int) -> None:
        self.loop, self.config, self.limit = loop, config, limit
        self.tasks: Dict[str, Tuple["asyncio.Future[object]", asyncio.Event]] = {}
        self._lock = threading.Lock()

    def rooms(self) -> List[str]:
        with self._lock:
            return sorted(r for r, (t, _) in self.tasks.items() if not t.done())

    def start(self, room: str) -> bool:
        """False when a listener is in the room already."""
        with self._lock:
            for name in [r for r, (t, _) in self.tasks.items() if t.done()]:
                del self.tasks[name]
            if room in self.tasks:
                return False
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Action items are taken in MAX_ROOMS rooms already. Try again later.")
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
            await action_items.run(room, self.config, stop=stop)
        except Exception as e:
            log.error("no action items for %s: %s", room, e)


def meetings(out_dir: str) -> List[Dict[str, object]]:
    out = []
    for info in sorted(Path(out_dir).glob("*/meeting.json"), reverse=True):
        try:
            out.append({"id": info.parent.name, **json.loads(info.read_text(encoding="utf-8"))})
        except (OSError, ValueError):
            continue
    return out


def make_handler(passcode: str, out_dir: str, problem: Optional[str], listeners: Optional[Listeners]) -> type:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/healthz":
                return self.send_json(200, {"ok": True})
            try:
                if not path.startswith("/api/action-items"):
                    raise Refused(404, "not found")
                check_bearer(self.headers.get("authorization"), passcode)
                if path == "/api/action-items":
                    return self.send_json(200, {"running": listeners.rooms() if listeners else [], "meetings": meetings(out_dir)})
                m = FILE.match(path)
                file = Path(out_dir) / m.group(1) / m.group(2) if m else None
                if file is None or not file.is_file():
                    raise Refused(404, "not found")
                data = file.read_bytes()
                self.send_response(200)
                self.send_header("content-type", TYPES[file.name])
                self.send_header("cache-control", "no-store")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except Refused as e:
                self.send_json(e.status, {"error": str(e)})

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            try:
                if path not in ("/api/action-items", "/api/action-items/stop"):
                    raise Refused(404, "not found")
                check_bearer(self.headers.get("authorization"), passcode)
                if listeners is None:
                    raise Refused(503, problem or "not configured")
                length = int(self.headers.get("content-length") or 0)
                if not 0 < length <= 4096:
                    raise Refused(400, "Send a JSON body")
                try:
                    body = json.loads(self.rfile.read(length))
                except ValueError:
                    raise Refused(400, "Send a JSON body") from None
                room = body.get("room") if isinstance(body, dict) else None
                if not isinstance(room, str) or not ROOM.match(room):
                    raise Refused(400, "Send {\"room\": \"<room name>\"}")
                if path == "/api/action-items":
                    started = listeners.start(room)
                    self.send_json(202 if started else 200, {"room": room, "identity": action_items.IDENTITY, "started": started})
                else:
                    self.send_json(200, {"room": room, "stopping": listeners.stop(room)})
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
            pass  # keep the console for the listeners

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[action_items.Config] = None
    problem: Optional[str] = None
    try:
        config = action_items.Config.from_env(env)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    listeners = None
    if config is not None:
        listeners = Listeners(asyncio.get_running_loop(), config, int(env.get("MAX_ROOMS") or 10))
    out_dir = config.out_dir if config else env.get("ACTION_ITEMS_DIR") or "action-items"
    httpd = ThreadingHTTPServer(("", port), make_handler(env.get("HOST_PASSCODE", ""), out_dir, problem, listeners))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Listening on http://localhost:%d" % port, flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    action_items.load_env_file()
    try:
        asyncio.run(serve(int(os.environ.get("PORT") or 8080)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
