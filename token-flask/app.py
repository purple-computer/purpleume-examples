"""A Flask token endpoint for purpleUMe: sign-in, POST /api/token and a test page.

Run it with `python app.py` on your computer, or with Gunicorn
(`gunicorn "app:create_app()"`) in the Dockerfile.
"""

from __future__ import annotations

import functools
import hashlib
import hmac
import logging
import os
import re
import secrets
from datetime import timedelta
from pathlib import Path
from typing import Callable, Mapping

from dotenv import load_dotenv
from flask import Flask, Response, g, jsonify, request, send_from_directory, session
from purpleume import AccessToken

from tokens import NotAllowed, User, mint_for

ROOM_RE = re.compile(r"[A-Za-z0-9_.:-]{1,128}")
NAME_MAX = 40
log = logging.getLogger("token-flask")


def create_app(env: Mapping[str, str] | None = None) -> Flask:
    if env is None:
        load_dotenv(Path(__file__).with_name(".env"))
        env = os.environ
    api_secret = env.get("PURPLEUME_API_SECRET", "")
    host_passcode = env.get("HOST_PASSCODE", "")
    viewer_passcode = env.get("VIEWER_PASSCODE", "")
    rooms = [r.strip() for r in env.get("ROOMS", "lobby").split(",") if r.strip()]
    ready = bool(api_secret) and len(host_passcode) >= 12
    if not ready:
        log.warning("Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more): /api/login and /api/token answer 500 until then.")

    app = Flask(__name__, static_folder=None)
    # Flask signs its session cookie with SECRET_KEY. This example derives it
    # from the API key secret so that it needs no second secret; with your own
    # application you already have a SECRET_KEY.
    app.secret_key = hmac.new(api_secret.encode(), b"token-flask session v1", hashlib.sha256).digest() if api_secret else secrets.token_bytes(32)
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=env.get("SESSION_COOKIE_SECURE") == "1",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
        MAX_CONTENT_LENGTH=4096,
    )
    # Tokens are signed locally, without a request to purpleUMe.
    signer = AccessToken(api_secret) if ready else None

    def error(status: int, message: str) -> Response:
        res = jsonify(error=message)
        res.status_code = status
        return res

    def not_ready() -> Response:
        return error(500, "Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server")

    def login_required(view: Callable[..., Response]) -> Callable[..., Response]:
        """Sets g.user from the session, or answers 401."""

        @functools.wraps(view)
        def wrapped(*args, **kwargs):
            if signer is None:
                return not_ready()
            data = session.get("user")
            if not isinstance(data, dict):
                return error(401, "sign in first")
            g.user = User(**data)
            return view(*args, **kwargs)

        return wrapped

    @app.after_request
    def no_store(res: Response) -> Response:
        if request.path.startswith("/api/"):
            res.headers["Cache-Control"] = "no-store"
        return res

    @app.get("/healthz")
    def healthz():
        return "ok"

    @app.post("/api/login")
    def login():
        # Stand-in for your sign-in (Flask-Login or your identity provider):
        # a passcode per role.
        if signer is None:
            return not_ready()
        body = request.get_json(silent=True) or {}
        name = body.get("name").strip() if isinstance(body.get("name"), str) else ""
        passcode = body.get("passcode") if isinstance(body.get("passcode"), str) else ""
        if not name or len(name) > NAME_MAX or any(ord(c) < 32 or ord(c) == 127 for c in name):
            return error(400, f"name: 1 to {NAME_MAX} characters")
        if same(passcode, host_passcode):
            role = "host"
        elif viewer_passcode and same(passcode, viewer_passcode):
            role = "viewer"
        else:
            return error(401, "wrong passcode")
        # The identity is made here once and kept in the session, so every
        # token of this sign-in, and every reconnect, is the same participant.
        user = User(id=f"user-{secrets.token_hex(6)}", name=name, role=role)
        session.clear()
        session.permanent = True
        session["user"] = user.__dict__
        return jsonify(identity=user.id, name=name, role=role, rooms=rooms)

    @app.post("/api/logout")
    def logout():
        session.clear()
        return "", 204

    @app.post("/api/token")
    @login_required
    def token():
        body = request.get_json(silent=True) or {}
        room = body.get("room") if isinstance(body.get("room"), str) else ""
        if not ROOM_RE.fullmatch(room):
            return error(400, "room: 1 to 128 characters of A-Z a-z 0-9 _ . : -")
        try:
            signed = mint_for(signer, g.user, room, rooms)
        except NotAllowed:
            return error(403, "you may not enter this room")
        log.info("token %s %s %s", g.user.id, g.user.role, room)
        return jsonify(token=signed, room=room, identity=g.user.id, role=g.user.role)

    static = Path(__file__).with_name("static")

    @app.get("/")
    def index():
        return send_from_directory(static, "index.html")

    @app.errorhandler(404)
    def not_found(_):
        return error(404, "not found")

    @app.errorhandler(413)
    def too_large(_):
        return error(413, "body too large")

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
