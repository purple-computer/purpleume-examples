# Mute a participant's microphone or camera from your server.
#
# The recipe is mute_track() below: participants.mute(room, identity,
# muted=True, sources=[source]) stops forwarding that track to everyone. The
# mute holds for that identity and source until the room closes, even if they
# publish again or rejoin, and they cannot lift it: only another call with
# muted=False does. The rest is what you need to try it: a page to join a call
# and a moderator page that lists the tracks in the room.
import hashlib
import hmac
import json
import os
import re
import time
from functools import lru_cache
from pathlib import Path
from typing import Literal

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from purpleume import AccessToken, Client, Grants, NotFoundError, PurpleumeError, RateLimitError, ValidationError

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def audit(**fields: object) -> None:
    # One JSON line per action. In your application, also insert a row in your
    # database, to review a session later.
    print(json.dumps({"time": int(time.time()), **fields}), flush=True)


# --- configuration, read when a request needs it --------------------------


@lru_cache(maxsize=1)
def purpleume(secret: str) -> tuple[Client, AccessToken]:
    return Client(secret), AccessToken(secret)


def sdk() -> tuple[Client, AccessToken]:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise HTTPException(500, "Set PURPLEUME_API_SECRET (see .env.example)")
    try:
        return purpleume(secret)
    except ValidationError:
        raise HTTPException(500, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


def check_passcode(given: str, name: str) -> None:
    expected = env(name)
    if len(expected) < 12:
        raise HTTPException(500, f"Set {name} to 12 or more characters")
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise HTTPException(401, "Wrong passcode")


def moderator(authorization: str = Header("")) -> str:
    """Who may mute people. The passcode stands in for your sign-in: in your
    application, load the signed-in user and check their moderator role."""
    check_passcode(authorization.removeprefix("Bearer "), "HOST_PASSCODE")
    return "moderator"


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    # ValidationError: a bad room name or identity, caught before any request.
    status = 400 if isinstance(err, ValidationError) else 429 if isinstance(err, RateLimitError) else 502
    return JSONResponse({"error": f"{err.code}: {err.message}"}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


# --- the recipe -------------------------------------------------------------

# purpleume:excerpt start
Source = Literal["microphone", "camera", "screen"]


def mute_track(room: str, identity: str, source: Source, *, muted: bool, actor: str) -> None:
    client, _ = sdk()
    try:
        # POST /v1/rooms/{room}/participants/{identity}/mute {"muted": ..., "sources": [...]}
        client.participants.mute(room, identity, muted=muted, sources=[source])
    except NotFoundError:
        raise HTTPException(404, "Not in the room any more") from None
    audit(action="mute" if muted else "unmute", room=room, identity=identity, source=source, actor=actor)


class MuteRequest(BaseModel):
    identity: str
    source: Source
    muted: bool = True


@app.post("/api/rooms/{room}/mute", status_code=204)
def mute(room: str, body: MuteRequest, actor: str = Depends(moderator)) -> Response:
    mute_track(room, body.identity, body.source, muted=body.muted, actor=actor)
    return Response(status_code=204)
# purpleume:excerpt end


@app.get("/api/rooms/{room}/participants")
def participants(room: str, _: str = Depends(moderator)) -> JSONResponse:
    client, _ = sdk()
    try:
        people = list(client.participants.list_all(room))
    except NotFoundError:
        people = []  # nobody is in the room, so it is not open
    rows = [
        {
            "identity": p.identity,
            "name": p.name,
            "tracks": [{"source": t.source, "kind": t.kind, "muted": t.muted} for t in p.tracks],
        }
        for p in people
    ]
    return JSONResponse({"participants": rows}, headers={"cache-control": "no-store"})


# --- to try it: tokens for the join page ------------------------------------


class TokenRequest(BaseModel):
    room: str
    name: str
    passcode: str


def identity_from_name(name: str) -> str:
    # The same name gives the same identity, so the mute is still there when
    # someone rejoins. In your application the identity is your user id.
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:32]
    if not slug:
        raise HTTPException(400, "Type a name with letters or digits")
    return slug


@app.post("/api/token")
def token(body: TokenRequest) -> JSONResponse:
    # Who: whoever knows ROOM_PASSCODE. Which room: any valid name. Decide both
    # from your own sign-in and data in your application.
    check_passcode(body.passcode, "ROOM_PASSCODE")
    identity = identity_from_name(body.name)
    _, access_token = sdk()
    signed = access_token.mint(
        room=body.room,
        identity=identity,
        name=body.name.strip()[:64],
        ttl=600,  # seconds to join; people already in the call stay connected
        grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
    )
    return JSONResponse({"token": signed, "identity": identity}, headers={"cache-control": "no-store"})


# The pages: index.html (join a call) and moderator.html (mute tracks).
# On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port} to join, and http://localhost:{port}/moderator.html to mute people")
    uvicorn.run(app, host="127.0.0.1", port=port)
