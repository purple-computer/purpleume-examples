# List the rooms that are open now and close them, from your server.
#
# Rooms are never created through the API: a room starts when its first
# participant joins with a token for its name, and ends when the last one
# leaves. What the REST API offers is rooms.list_all() (who is live now),
# rooms.get() and participants.list_all() (one room), and rooms.close()
# (everyone in it is disconnected). This file serves a page for your
# operations staff; sweep.py closes rooms that have run too long, from cron.
import datetime as dt
import hashlib
import hmac
import json
import os
import time
from functools import lru_cache
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from purpleume import Client, NotFoundError, PurpleumeError, RateLimitError, Room, ValidationError

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def audit(**fields: object) -> None:
    # One JSON line per close. In your application, also keep it in your database.
    print(json.dumps({"time": int(time.time()), **fields}), flush=True)


# --- configuration, read when it is needed ----------------------------------


@lru_cache(maxsize=1)
def make_client(secret: str) -> Client:
    return Client(secret)


class ConfigError(Exception):
    pass


def client() -> Client:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise ConfigError("Set PURPLEUME_API_SECRET (see .env.example)")
    try:
        return make_client(secret)
    except ValidationError:
        raise ConfigError("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


def admin(authorization: str = Header("")) -> str:
    """Who may see and close rooms. The passcode stands in for your sign-in: in
    your application, check your staff's own accounts and role."""
    expected = env("ADMIN_PASSCODE")
    if len(expected) < 12:
        raise HTTPException(500, "Set ADMIN_PASSCODE to 12 or more characters")
    given = authorization.removeprefix("Bearer ")
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise HTTPException(401, "Wrong passcode")
    return "admin"


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(ConfigError)
def config_error(_: Request, err: ConfigError) -> JSONResponse:
    return JSONResponse({"error": str(err)}, status_code=500, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    # ValidationError: a bad room name, caught before any request.
    status = 400 if isinstance(err, ValidationError) else 429 if isinstance(err, RateLimitError) else 502
    return JSONResponse({"error": f"{err.code}: {err.message}"}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


# --- the recipe -------------------------------------------------------------


def room_row(room: Room) -> dict[str, object]:
    return {
        "name": room.name,
        "participantCount": room.participant_count,
        "createdAt": room.created_at.isoformat(),
        "moderated": room.moderated,
    }


# purpleume:excerpt start
def close_room(name: str, *, actor: str) -> bool:
    """Close one room. False when nobody was in it any more."""
    try:
        client().rooms.close(name)  # DELETE /v1/rooms/{room}
    except NotFoundError:
        return False
    audit(action="close", room=name, actor=actor)
    return True


def stale_rooms(rooms: list[Room], *, older_than: dt.timedelta, prefix: str, now: dt.datetime) -> list[Room]:
    """The rooms sweep.py closes: their name starts with prefix and they
    started longer ago than older_than."""
    return [r for r in rooms if r.name.startswith(prefix) and now - r.created_at > older_than]


@app.get("/api/rooms")
def list_rooms(_: str = Depends(admin)) -> JSONResponse:
    # GET /v1/rooms, every page. Only rooms with someone in them are listed.
    rooms = [room_row(r) for r in client().rooms.list_all()]
    return JSONResponse({"rooms": rooms}, headers={"cache-control": "no-store"})


@app.get("/api/rooms/{name}")
def get_room(name: str, _: str = Depends(admin)) -> JSONResponse:
    try:
        room = client().rooms.get(name)  # GET /v1/rooms/{room}
        people = list(client().participants.list_all(name))
    except NotFoundError:
        raise HTTPException(404, "Nobody is in this room now") from None
    body = {
        **room_row(room),
        "participants": [{"identity": p.identity, "name": p.name, "joinedAt": p.joined_at.isoformat()} for p in people],
    }
    return JSONResponse(body, headers={"cache-control": "no-store"})
# purpleume:excerpt end


@app.post("/api/rooms/{name}/close", status_code=204)
def close(name: str, actor: str = Depends(admin)) -> Response:
    if not close_room(name, actor=actor):
        raise HTTPException(404, "Nobody is in this room now")
    return Response(status_code=204)


# The page: index.html.
# On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port)
