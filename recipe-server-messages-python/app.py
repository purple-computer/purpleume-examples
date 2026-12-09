# Send messages into a room from your server.
#
# The recipe is send_notice() below: rooms.send_message(room, payload, topic=...,
# to=[...]) posts a small message to everyone in an open room, or to the
# identities you name, without your server joining the call. The rest is what
# you need to try it: a host page that types the notice, and a page to join
# the call and see it arrive. notify.py sends the same message from a script.
import hashlib
import hmac
import json
import os
import re
import time
from functools import lru_cache
from pathlib import Path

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

TOPIC = "notice"  # the clients show messages on this topic as notices
MAX_TEXT = 500  # characters; a message carries at most 4096 bytes of UTF-8


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def audit(**fields: object) -> None:
    # One JSON line per message sent. In your application, insert a row, so
    # you can answer "what did the server say in this room, and when".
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


def host(authorization: str = Header("")) -> str:
    """Who may send notices. The passcode stands in for your sign-in: in your
    application, load the signed-in user and check they host this room."""
    check_passcode(authorization.removeprefix("Bearer "), "HOST_PASSCODE")
    return "host"


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    # ValidationError: a bad room name, topic or identity, caught before any request.
    status = 400 if isinstance(err, ValidationError) else 429 if isinstance(err, RateLimitError) else 502
    return JSONResponse({"error": f"{err.code}: {err.message}"}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


# --- the recipe -------------------------------------------------------------


# purpleume:excerpt start
def send_notice(room: str, text: str, *, to: list[str], actor: str) -> None:
    """Post a notice into an open room: to everyone, or only to the identities
    in `to` (1 to 16). The clients read it on their `message` event."""
    client, _ = sdk()
    payload = json.dumps({"text": text, "private": bool(to)})
    try:
        # POST /v1/rooms/{room}/messages
        client.rooms.send_message(room, payload, topic=TOPIC, to=to or None)
    except NotFoundError:
        # The room is not open, or none of `to` is in it.
        raise HTTPException(404, "Nobody to send to: the room is empty, or they left") from None
    audit(action="notice", room=room, to=to, actor=actor, text=text)


class NoticeRequest(BaseModel):
    text: str
    to: list[str] = []


@app.post("/api/rooms/{room}/messages", status_code=204)
def notice(room: str, body: NoticeRequest, actor: str = Depends(host)) -> Response:
    text = body.text.strip()
    if not 1 <= len(text) <= MAX_TEXT:
        raise HTTPException(400, f"Type 1 to {MAX_TEXT} characters")
    if len(body.to) > 16:
        raise HTTPException(400, "Choose at most 16 people")
    send_notice(room, text, to=body.to, actor=actor)
    return Response(status_code=204)
# purpleume:excerpt end


@app.get("/api/rooms/{room}/participants")
def participants(room: str, _: str = Depends(host)) -> JSONResponse:
    # For the host page's "Send to" list.
    client, _ = sdk()
    try:
        people = list(client.participants.list_all(room))
    except NotFoundError:
        people = []  # nobody is in the room, so it is not open
    rows = [{"identity": p.identity, "name": p.name} for p in people]
    return JSONResponse({"participants": rows}, headers={"cache-control": "no-store"})


# --- to try it: tokens for the join page ------------------------------------


class TokenRequest(BaseModel):
    room: str
    name: str
    passcode: str


def identity_from_name(name: str) -> str:
    # In your application the identity is your user id, from the session.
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
        # message=False: they receive messages but cannot send any, so every
        # notice on the page comes from your server.
        grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
    )
    return JSONResponse({"token": signed, "identity": identity}, headers={"cache-control": "no-store"})


# The pages: index.html (join a call) and host.html (send notices).
# On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port} to join, and http://localhost:{port}/host.html to send notices")
    uvicorn.run(app, host="127.0.0.1", port=port)
