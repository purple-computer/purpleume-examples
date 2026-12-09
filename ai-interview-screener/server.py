"""Serves the candidate's page and the recruiter's page, signs connection
tokens, and sends an interviewer into each new interview.

    python server.py

POST /api/token checks ROOM_PASSCODE and the candidate's name, picks a new
room and starts an interviewer there. POST /api/summaries checks
RECRUITER_PASSCODE and returns the saved summaries. GET /healthz answers 200 while the process runs, also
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
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import agent

log = logging.getLogger("server")

HERE = Path(__file__).resolve().parent
ROOM_PREFIX = "screen-"
GUEST = re.compile(r"^candidate-[0-9a-f]{6}$")
NAME = re.compile(r"^[^\W_][\w .'-]{0,39}$")  # letters and digits of any script, spaces, . ' -

FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("public/style.css", "text/css; charset=utf-8"),
    "/recruiter": ("public/recruiter.html", "text/html; charset=utf-8"),
    "/recruiter.js": ("public/recruiter.js", "text/javascript; charset=utf-8"),
}


class Refused(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def check_passcode(given: object, expected: str, name: str = "ROOM_PASSCODE") -> None:
    """The passcodes stand in for your sign-in."""
    if len(expected) < 12:
        raise Refused(503, "Set %s to 12 or more characters" % name)
    given = given if isinstance(given, str) else ""
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise Refused(401, "Wrong passcode")


def mint_candidate_token(tokens: AccessToken, room: str, identity: str, name: str) -> str:
    return tokens.mint(
        room=room,
        identity=identity,
        name=name,  # the interviewer greets the candidate by this name
        ttl=600,  # seconds to join; a candidate already in the interview stays connected
        max_resolution="audio",  # the same voice-only room as the interviewer
        # Written out: a token without grants allows everything. The candidate
        # sends one kind of message, "I have finished" (interview.next).
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=True),
    )


def check_name(given: object) -> str:
    name = given.strip() if isinstance(given, str) else ""
    if not NAME.match(name):
        raise Refused(400, "Type your name (up to 40 letters)")
    return name


def read_summaries(directory: Path) -> List[Dict[str, object]]:
    """The saved interviews, the latest first."""
    records = []
    for path in directory.glob("*.json") if directory.is_dir() else []:
        try:
            records.append(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return sorted(records, key=lambda r: r.get("finished_at") or 0, reverse=True)


class Conversations:
    """One interviewer per interview, at most MAX_CONVERSATIONS at a time.
    Lives on the event loop of the main thread; the HTTP threads call start()
    and active()."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: agent.Config, limit: int, prefix: str = ROOM_PREFIX) -> None:
        self.loop, self.config, self.limit, self.prefix = loop, config, limit, prefix
        self.tasks: Dict[str, "asyncio.Future[None]"] = {}
        self._lock = threading.Lock()

    def active(self, room: str) -> bool:
        with self._lock:
            task = self.tasks.get(room)
            return task is not None and not task.done()

    def start(self) -> str:
        with self._lock:
            for room in [r for r, t in self.tasks.items() if t.done()]:
                del self.tasks[room]
            if len(self.tasks) >= self.limit:
                raise Refused(503, "Every interviewer is busy. Try again in a minute.")
            room = self.prefix + secrets.token_hex(4)
            self.tasks[room] = asyncio.run_coroutine_threadsafe(self._run(room), self.loop)
            return room

    async def _run(self, room: str) -> None:
        try:
            await agent.run(room, self.config)
        except Exception as e:
            log.error("the interviewer could not stay in %s: %s", room, e)


def token_response(body: Dict[str, object], passcode: str, config: Optional[agent.Config],
                   problem: Optional[str], conversations: Optional[Conversations]) -> Dict[str, object]:
    check_passcode(body.get("passcode"), passcode)
    if config is None or conversations is None:
        raise Refused(503, problem or "not configured")
    tokens = AccessToken(config.api_secret)
    name = check_name(body.get("name"))
    room, identity = body.get("room"), body.get("identity")
    if room is not None:
        # A new token for an interview that is going on (the SDK asks when it reconnects).
        if not isinstance(room, str) or not isinstance(identity, str) or not GUEST.match(identity) or not conversations.active(room):
            raise Refused(404, "This interview has ended")
        return {"token": mint_candidate_token(tokens, room, identity, name)}
    identity = "candidate-" + secrets.token_hex(3)
    room = conversations.start()
    return {"token": mint_candidate_token(tokens, room, identity, name), "room": room, "identity": identity,
            "agent": agent.IDENTITY, "questions": len(config.plan.questions)}


def make_handler(passcode: str, config: Optional[agent.Config], problem: Optional[str],
                 conversations: Optional[Conversations], recruiter_passcode: str = "") -> type:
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
            path = urlsplit(self.path).path
            if path not in ("/api/token", "/api/summaries"):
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
                if path == "/api/summaries":
                    check_passcode(body.get("passcode"), recruiter_passcode, "RECRUITER_PASSCODE")
                    if config is None:
                        raise Refused(503, problem or "not configured")
                    return self.send_json(200, {"job": config.plan.job, "interviews": read_summaries(config.summaries)})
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
    handler = make_handler(env.get("ROOM_PASSCODE", ""), config, problem, conversations, env.get("RECRUITER_PASSCODE", ""))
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
