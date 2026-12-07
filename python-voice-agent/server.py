"""Serves the page, signs connection tokens, and sends the agent into the room.

    python server.py

/token gives the page a token, and starts the agent in the same room if it is
not there yet. The agent leaves when it has been alone for a while.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, Optional, Tuple
from urllib.parse import urlsplit

from purpleume import AccessToken, Grants

import agent

log = logging.getLogger("server")

ROOM = "voice-agent"
HERE = Path(__file__).resolve().parent

FILES: Dict[str, Tuple[str, str]] = {
    "/": ("public/index.html", "text/html; charset=utf-8"),
    "/app.js": ("public/app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("public/style.css", "text/css; charset=utf-8"),
}

# /token has no sign-in, so it answers this computer only. A request that came
# through a tunnel or a proxy (ngrok, cloudflared, a reverse proxy) arrives
# from 127.0.0.1 too; these headers give it away.
PROXY_HEADERS = ("forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "cf-connecting-ip", "true-client-ip", "via")


def from_this_computer(address: str, headers: Dict[str, str]) -> bool:
    address = address.removeprefix("::ffff:")
    names = {name.lower() for name in headers}
    return (address == "::1" or address.startswith("127.")) and not any(h in names for h in PROXY_HEADERS)


def mint_guest_token(tokens: AccessToken) -> Tuple[str, str]:
    # Whoever gets a token can join. In your application, check who is signed
    # in here and take the identity from the session.
    identity = "guest-" + secrets.token_hex(3)
    token = tokens.mint(
        room=ROOM,
        identity=identity,
        ttl=600,  # seconds to join; people already in the call stay connected
        max_resolution="audio",  # the same voice-only room as the agent
        # Written out: a token without grants allows everything.
        grants=Grants(publish=True, subscribe=True, sources=["microphone"], message=False),
    )
    return identity, token


class AgentRunner:
    """At most one agent in the room. Lives on the event loop of the main thread."""

    def __init__(self, loop: asyncio.AbstractEventLoop, config: agent.Config) -> None:
        self.loop, self.config = loop, config
        self.task: Optional[asyncio.Task[None]] = None

    def ensure(self) -> None:
        """Thread-safe: starts the agent unless it is in the room already."""
        self.loop.call_soon_threadsafe(self._ensure)

    def _ensure(self) -> None:
        if self.task is None or self.task.done():
            self.task = self.loop.create_task(self._run())

    async def _run(self) -> None:
        try:
            await agent.run(ROOM, self.config)
        except Exception as e:
            log.error("the agent could not stay in the room: %s", e)


def make_handler(tokens: AccessToken, runner: AgentRunner) -> type:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/token":
                if not from_this_computer(self.client_address[0], dict(self.headers)):
                    return self.send_json(403, {"error": "this example answers this computer only"})
                identity, token = mint_guest_token(tokens)
                runner.ensure()
                return self.send_json(200, {"token": token, "identity": identity, "agent": agent.IDENTITY})
            file = FILES.get(path)
            if file is None:
                return self.send_json(404, {"error": "not found"})
            body = (HERE / file[0]).read_bytes()
            self.send_response(200)
            self.send_header("content-type", file[1])
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, status: int, body: object) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("cache-control", "no-store")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format: str, *args: object) -> None:
            pass  # the token is in no URL, but keep the console for the agent

    return Handler


async def serve(config: agent.Config, port: int) -> None:
    runner = AgentRunner(asyncio.get_running_loop(), config)
    # Only this computer can reach the server: /token has no sign-in.
    httpd = ThreadingHTTPServer(("127.0.0.1", port), make_handler(AccessToken(config.api_secret), runner))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    print("Open http://localhost:%d and click Join" % port, flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        httpd.shutdown()
        if runner.task is not None:
            runner.task.cancel()
            await asyncio.gather(runner.task, return_exceptions=True)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    os.chdir(HERE)
    agent.load_env_file()
    try:
        config = agent.Config.from_env(dict(os.environ))
    except ValueError as e:
        sys.exit(str(e))
    try:
        asyncio.run(serve(config, int(os.environ.get("PORT") or 3000)))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
