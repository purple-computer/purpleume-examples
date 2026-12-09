"""Serves the lesson page, signs connection tokens, and sends a tutor into
each new lesson.

    python server.py

POST /api/token checks ROOM_PASSCODE, picks a new room for the lesson and
starts a tutor there with the level the learner chose. GET /healthz answers
200 while the process runs, also when a setting is missing (the log and
/api/token say which).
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

import tutor
from voice import load_env_file

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent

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


def mint_learner_token(tokens: AccessToken, room: str, identity: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        ttl=600,  # seconds to join; people already in the lesson stay connected
        max_resolution="audio",  # the same voice-only room as the tutor
        # Written out: a token without grants allows everything. The learner
        # speaks, hears the tutor, and sends repeat and slow as messages.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


class Lessons:
    """One tutor per lesson, at most `limit` at a time. Lives on the event
    loop of the main thread; the HTTP threads call start() and learner()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: tutor.Config, limit: int, prefix: str) -> None:
        self.loop, self.config, self.limit, self.prefix = loop, config, limit, prefix
        self.tasks: Dict[str, Tuple[str, "asyncio.Future[None]"]] = {}  # room -> (learner, tutor)
        self._lock = threading.Lock()

    def learner(self, room: str) -> Optional[str]:
        """The learner of a lesson that is going on."""
        with self._lock:
            entry = self.tasks.get(room)
            return entry[0] if entry is not None and not entry[1].done() else None

    def start(self, level: str, explain: str) -> Tuple[str, str]:
        with self._lock:
            for room in [r for r, (_, t) in self.tasks.items() if t.done()]:
                del self.tasks[room]
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Every tutor is busy. Try again in a minute.")
            room, learner = self.prefix + secrets.token_hex(4), "learner-" + secrets.token_hex(3)
            lesson = tutor.Lesson(learner=learner, level=level, explain=explain)
            self.tasks[room] = (learner, asyncio.run_coroutine_threadsafe(self._run(room, lesson), self.loop))
            return room, learner

    async def _run(self, room: str, lesson: tutor.Lesson) -> None:
        try:
            await tutor.run(room, self.config, lesson)
        except Exception as e:
            log.error("the tutor could not stay in %s: %s", room, e)


def token_response(body: Dict[str, object], passcode: str, config: Optional[tutor.Config],
                   problem: Optional[str], lessons: Optional[Lessons]) -> Dict[str, object]:
    check_passcode(body.get("passcode"), passcode)
    if config is None or lessons is None:
        raise Refused(503, problem or "not configured")
    tokens = AccessToken(config.api_secret)
    room = body.get("room")
    if room is not None:
        # A new token for a lesson that is going on (the SDK asks when it reconnects).
        learner = lessons.learner(room) if isinstance(room, str) else None
        if learner is None or body.get("identity") != learner:
            raise Refused(404, "This lesson has ended")
        return {"token": mint_learner_token(tokens, room, learner)}
    level, explain = body.get("level"), body.get("explain")
    if level not in tutor.LEVELS:
        raise Refused(400, "level is beginner, intermediate or advanced")
    if explain not in tutor.EXPLAIN:
        raise Refused(400, "explain is one of " + ", ".join(tutor.EXPLAIN))
    room, learner = lessons.start(str(level), str(explain))
    return {"token": mint_learner_token(tokens, room, learner), "room": room, "identity": learner,
            "tutor": tutor.IDENTITY}


def make_handler(passcode: str, config: Optional[tutor.Config], problem: Optional[str],
                 lessons: Optional[Lessons]) -> type:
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
                self.send_json(200, token_response(body, passcode, config, problem, lessons))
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
            pass  # tokens travel in bodies, never in URLs; keep the console for the tutors

    return Handler


async def serve(port: int) -> None:
    env = dict(os.environ)
    config: Optional[tutor.Config] = None
    problem: Optional[str] = None
    try:
        config = tutor.Config.from_env(env)
    except ValueError as e:
        problem = str(e)
        log.error("%s", problem)  # /healthz still answers, so the platform shows the service
    lessons = None
    if config is not None:
        lessons = Lessons(asyncio.get_running_loop(), config, int(env.get("MAX_CONVERSATIONS") or 4),
                          env.get("ROOM_PREFIX") or "lesson-")
    httpd = ThreadingHTTPServer(("", port), make_handler(env.get("ROOM_PASSCODE", ""), config, problem, lessons))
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
