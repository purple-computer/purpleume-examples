"""A video call with htmx: Flask renders every page and fragment, and one small
script (static/call.js) joins the purpleUMe room.

Run it with `python app.py` on your computer, or with Gunicorn
(`gunicorn "app:create_app()"`) in the Dockerfile.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import secrets
import threading
import time
from datetime import timedelta
from pathlib import Path
from typing import Any, Callable, Mapping

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, render_template, request, session
from purpleume import AccessToken, Client, Grants, PurpleumeError

NAME_MAX = 40
ROOM_RE = re.compile(r"[a-z0-9][a-z0-9-]{2,63}")
# Seconds a token can be used to join. People already in the call stay
# connected; call.js asks /token again when the SDK reconnects.
TOKEN_TTL = 600
# Written out in full: anything left out of grants is allowed.
GRANTS = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False)
log = logging.getLogger("htmx")


class Cached:
    """Keeps the result of a REST call for a few seconds.

    Every open page polls the room list and the roster. Without this, ten
    pages would mean ten REST calls every five seconds.
    """

    def __init__(self, seconds: float, clock: Callable[[], float] = time.monotonic) -> None:
        self.seconds = seconds
        self.clock = clock
        self.lock = threading.Lock()
        self.values: dict[str, tuple[float, Any]] = {}

    def get(self, key: str, load: Callable[[], Any]) -> Any:
        with self.lock:
            hit = self.values.get(key)
            if hit and self.clock() - hit[0] < self.seconds:
                return hit[1]
        value = load()
        with self.lock:
            self.values[key] = (self.clock(), value)
        return value


def create_app(env: Mapping[str, str] | None = None, rest: Any = None) -> Flask:
    """``rest`` replaces the purpleUMe REST client in the tests."""
    if env is None:
        load_dotenv(Path(__file__).with_name(".env"))
        env = os.environ
    api_secret = env.get("PURPLEUME_API_SECRET", "")
    passcode = env.get("ROOM_PASSCODE", "")
    rooms = [r.strip() for r in env.get("ROOMS", "lobby,standup").split(",") if ROOM_RE.fullmatch(r.strip())]
    ready = bool(api_secret) and len(passcode) >= 12 and bool(rooms)
    if not ready:
        log.warning("Set PURPLEUME_API_SECRET, ROOM_PASSCODE (12 characters or more) and ROOMS: joining answers an error until then.")

    app = Flask(__name__, static_folder="static")
    # Flask signs its session cookie with SECRET_KEY. This example derives it
    # from the API key secret so that it needs no second secret; your
    # application already has a SECRET_KEY.
    app.secret_key = hmac.new(api_secret.encode(), b"htmx session v1", hashlib.sha256).digest() if api_secret else secrets.token_bytes(32)
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=env.get("SESSION_COOKIE_SECURE") == "1",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
        MAX_CONTENT_LENGTH=4096,
    )
    # Tokens are signed locally, without a request to purpleUMe. The REST
    # client is used for the room list and the roster only.
    signer = AccessToken(api_secret) if ready else None
    if rest is None and api_secret:
        rest = Client(api_secret)
    counts_cache = Cached(3)
    roster_cache = Cached(2)

    def current() -> dict[str, str] | None:
        """The signed-in caller and their room, from Flask's signed session cookie."""
        user = session.get("user")
        if isinstance(user, dict) and user.get("room") in rooms and signer is not None:
            return user
        return None

    def mint(user: dict[str, str]) -> str:
        # The room, the identity and the grants come from the session, never from the request.
        return signer.mint(room=user["room"], identity=user["id"], name=user["name"], ttl=TOKEN_TTL, grants=GRANTS)

    def lobby(error: str = "", status: int = 200, form: Mapping[str, str] | None = None) -> tuple[str, int]:
        return render_template("_lobby.html", rooms=rooms, error=error, form=form or {}), status

    @app.after_request
    def no_store(res: Response) -> Response:
        if not request.path.startswith("/static/"):
            res.headers["Cache-Control"] = "no-store"
        return res

    @app.get("/healthz")
    def healthz():
        return "ok"

    @app.get("/")
    def index():
        # A reload during a call starts again at the lobby: the old page left the room.
        session.pop("user", None)
        return render_template("index.html", rooms=rooms, error="", form={})

    @app.get("/lobby")
    def lobby_fragment():
        return lobby()

    @app.get("/rooms")
    def room_list():
        """The room list fragment: how many people are in each room of this app."""

        def load() -> dict[str, int] | None:
            try:
                return {r.name: r.participant_count for r in rest.rooms.list_all(limit=100)}
            except PurpleumeError as err:
                log.warning("rooms.list: %s", err)
                return None

        counts = counts_cache.get("rooms", load) if rest is not None else None
        return render_template("_rooms.html", rooms=rooms, counts=counts)

    @app.post("/join")
    def join():
        """hx-post from the lobby form: answers the call fragment, or the form with an error (422)."""
        if signer is None:
            return lobby("Set PURPLEUME_API_SECRET, ROOM_PASSCODE and ROOMS on the server", 500)
        form = request.form
        name = form.get("name", "").strip()
        room = form.get("room", "")
        if not name or len(name) > NAME_MAX or any(ord(c) < 32 or ord(c) == 127 for c in name):
            return lobby(f"Name: 1 to {NAME_MAX} characters", 422, form)
        if room not in rooms:
            return lobby("Pick one of the rooms", 422, form)
        if not same(form.get("passcode", ""), passcode):
            return lobby("Wrong passcode", 422, form)
        # The identity is made here, once per join, and kept in the session so
        # that a reconnect comes back as the same participant.
        user = {"id": f"user-{secrets.token_hex(6)}", "name": name, "room": room}
        session.clear()
        session.permanent = True
        session["user"] = user
        log.info("join %s %s", user["id"], room)
        return render_template("_call.html", user=user, token=mint(user))

    @app.post("/token")
    def token():
        """getToken of call.js: a new token for the room in the session, when the SDK reconnects."""
        user = current()
        if user is None:
            return jsonify(error="join from the lobby first"), 401
        return jsonify(token=mint(user))

    @app.get("/roster")
    def roster():
        """The roster fragment of the caller's room, from the REST API."""
        user = current()
        if user is None:
            return "", 204  # nothing to swap: the call is over

        def load() -> list[Any] | None:
            try:
                return list(rest.participants.list_all(user["room"]))
            except PurpleumeError as err:
                log.warning("participants.list: %s", err)
                return None

        people = roster_cache.get(user["room"], load)
        return render_template("_roster.html", people=people, me=user["id"])

    @app.post("/leave")
    def leave():
        """call.js has disconnected already; this forgets the room and swaps the lobby back in."""
        session.pop("user", None)
        return lobby()

    @app.errorhandler(413)
    def too_large(_):
        return lobby("Too much data", 413)

    return app


def same(given: str, want: str) -> bool:
    """Compares in constant time; hashing first makes both sides the same length."""
    if not want:
        return False
    return hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(want.encode()).digest())


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    load_dotenv(Path(__file__).with_name(".env"))
    port = int(os.environ.get("PORT") or 3000)
    print(f"Open http://localhost:{port}")
    create_app().run(host="127.0.0.1", port=port)
