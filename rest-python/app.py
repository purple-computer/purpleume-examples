# An operator console for purpleUMe rooms, in Python with FastAPI and the
# purpleume package: list the live rooms, look into one, remove or ban a
# participant, mute a microphone, send an announcement, close a room, and mint
# a token to look in yourself. The page (public/index.html) calls the JSON
# routes below with the operator passcode; cli.py makes the same calls from a
# terminal.
import hashlib
import hmac
import json
import os
import time
from functools import lru_cache
from pathlib import Path
from typing import Optional

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from purpleume import (
    AccessToken,
    APIError,
    Client,
    Grants,
    Participant,
    PurpleumeError,
    Room,
    ValidationError,
)

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

TOKEN_TTL = 600  # seconds a token minted here can be used to join


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def audit(request: Request, action: str, room: str, identity: str = "") -> None:
    # One JSON line per action. A real back office keeps this in a database,
    # with who did it and why.
    print(json.dumps({"time": int(time.time()), "action": action, "room": room, "identity": identity, "from": client_ip(request)}), flush=True)


# --- configuration, read when a request needs it --------------------------


@lru_cache(maxsize=1)
def purpleume(secret: str) -> tuple[Client, AccessToken]:
    # One client for every REST call. It retries what is safe to retry.
    return Client(secret, timeout=10), AccessToken(secret)


def sdk() -> tuple[Client, AccessToken]:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise HTTPException(500, "Set PURPLEUME_API_SECRET (see .env.example)")
    try:
        return purpleume(secret)
    except ValidationError:
        raise HTTPException(500, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


# --- the passcode, with a lockout -------------------------------------------

failures: dict[str, list[float]] = {}
MAX_FAILURES, FAILURE_WINDOW = 10, 60.0


def client_ip(request: Request) -> str:
    # Vercel and Railway put the client's address first in X-Forwarded-For.
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    return forwarded or (request.client.host if request.client else "unknown")


def operator(request: Request, authorization: str = Header("")) -> None:
    """Lets a request through only with "Authorization: Bearer <ADMIN_PASSCODE>".
    The page keeps the passcode in sessionStorage and sends it as a header, not
    a cookie, so another site cannot make the browser call these routes."""
    expected = env("ADMIN_PASSCODE")
    if len(expected) < 12:
        raise HTTPException(500, "Set ADMIN_PASSCODE to at least 12 characters (see .env.example)")
    ip, now = client_ip(request), time.time()
    recent = [t for t in failures.get(ip, []) if t > now - FAILURE_WINDOW]
    if len(recent) >= MAX_FAILURES:
        raise HTTPException(429, "too many wrong passcodes, wait a minute")
    given = authorization.removeprefix("Bearer ")
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        failures[ip] = recent + [now]
        raise HTTPException(401, "wrong passcode")


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    # The REST API's own status and stable code, so the page can show
    # not_found or rate_limited as they are. ValidationError: bad input,
    # refused by the SDK before any request.
    if isinstance(err, ValidationError):
        status = 400
    elif isinstance(err, APIError) and err.status and 400 <= err.status < 500:
        status = err.status
    else:
        status = 502
    return JSONResponse({"error": err.code, "message": err.message}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


def room_row(r: Room) -> dict:
    return {"name": r.name, "region": r.region, "participantCount": r.participant_count, "createdAt": r.created_at.isoformat(), "moderated": r.moderated}


def participant_row(p: Participant) -> dict:
    tracks = [{"sid": t.sid, "kind": t.kind, "source": t.source, "muted": t.muted} for t in p.tracks]
    return {"identity": p.identity, "name": p.name, "joinedAt": p.joined_at.isoformat(), "tracks": tracks}


def no_store(content: dict) -> JSONResponse:
    return JSONResponse(content, headers={"cache-control": "no-store"})


# --- rooms ------------------------------------------------------------------
# The routes are plain def functions: FastAPI runs the blocking SDK calls in
# its thread pool, so the event loop is not held up.


@app.get("/api/rooms", dependencies=[Depends(operator)])
def list_rooms() -> JSONResponse:
    client, _ = sdk()
    # GET /v1/rooms, every page. Only rooms with someone in them are listed.
    return no_store({"rooms": [room_row(r) for r in client.rooms.list_all()]})


# purpleume:excerpt start
@app.get("/api/rooms/{room}", dependencies=[Depends(operator)])
def get_room(room: str) -> JSONResponse:
    client, _ = sdk()
    # NotFoundError when nobody is in the room: rooms exist only while someone is in them.
    info = client.rooms.get(room)  # GET /v1/rooms/{room}
    people = client.participants.list_all(room)  # GET /v1/rooms/{room}/participants, every page
    return no_store({"room": room_row(info), "participants": [participant_row(p) for p in people]})


@app.delete("/api/rooms/{room}/participants/{identity}", status_code=204)
def remove_participant(room: str, identity: str, request: Request, ban: bool = False, _: None = Depends(operator)) -> Response:
    client, _ = sdk()
    # With ban=True the identity cannot rejoin this room until its current tokens expire.
    client.participants.remove(room, identity, ban=ban)
    audit(request, "remove and ban" if ban else "remove", room, identity)
    return Response(status_code=204)


class MuteRequest(BaseModel):
    muted: bool
    sources: Optional[list[str]] = None


@app.post("/api/rooms/{room}/participants/{identity}/mute", status_code=204)
def mute_participant(room: str, identity: str, body: MuteRequest, request: Request, _: None = Depends(operator)) -> Response:
    client, _ = sdk()
    # Holds for this identity and these sources until the room closes, even if
    # they publish again or rejoin. Only the server lifts it, with muted=False.
    client.participants.mute(room, identity, muted=body.muted, sources=body.sources)
    audit(request, "mute" if body.muted else "unmute", room, identity)
    return Response(status_code=204)
# purpleume:excerpt end


@app.delete("/api/rooms/{room}", status_code=204)
def close_room(room: str, request: Request, _: None = Depends(operator)) -> Response:
    client, _ = sdk()
    # Disconnects everyone. Joining again with a valid token starts the room anew.
    client.rooms.close(room)
    audit(request, "close room", room)
    return Response(status_code=204)


class MessageRequest(BaseModel):
    payload: str
    topic: str = "announcements"


@app.post("/api/rooms/{room}/messages", status_code=204)
def send_message(room: str, body: MessageRequest, request: Request, _: None = Depends(operator)) -> Response:
    client, _ = sdk()
    # Everyone in the room whose client connected with messages on receives it,
    # without a sender. It is not stored: whoever joins later does not get it.
    client.rooms.send_message(room, body.payload, topic=body.topic)
    audit(request, "message", room)
    return Response(status_code=204)


# --- tokens -----------------------------------------------------------------


class TokenRequest(BaseModel):
    room: str
    identity: str
    name: Optional[str] = None
    publish: bool = False


@app.post("/api/tokens", dependencies=[Depends(operator)])
def mint_token(body: TokenRequest, request: Request) -> JSONResponse:
    """A token for an operator who wants to look into a room, signed locally
    without a call to purpleUMe. By default it can only watch and listen; with
    publish it may also send camera and microphone, for testing a room."""
    _, access_token = sdk()
    grants = Grants(publish=body.publish, subscribe=True, message=False)
    if body.publish:
        grants = Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False)
    token = access_token.mint(room=body.room, identity=body.identity, name=body.name, ttl=TOKEN_TTL, grants=grants)
    audit(request, "token", body.room, body.identity)
    return no_store({"token": token, "expiresIn": TOKEN_TTL})


# The page. On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Operator console on http://localhost:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port)
