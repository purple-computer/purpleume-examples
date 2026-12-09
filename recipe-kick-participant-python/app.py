# Remove a participant from a room, from your server.
#
# The recipe is remove_participant() below: participants.remove(room, identity)
# disconnects someone, and ban=True also keeps that identity out of the room.
# The rest is what you need to try it: a page to join a call, a host page that
# lists who is in the room, and a webhook that confirms each removal.
import hashlib
import hmac
import json
import os
import re
import time
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from purpleume import (
    AccessToken,
    Client,
    Grants,
    NotFoundError,
    ParticipantEventData,
    PurpleumeError,
    RateLimitError,
    ValidationError,
    WebhookSignatureError,
    verify_webhook,
)

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def audit(**fields: object) -> None:
    # One JSON line per action. In your application, also insert a row in your
    # database, so support can answer "who removed me and why" later.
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
    """Who may remove people. The passcode stands in for your sign-in: in your
    application, load the signed-in user and check they host this room."""
    check_passcode(authorization.removeprefix("Bearer "), "HOST_PASSCODE")
    return "host"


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
def remove_participant(room: str, identity: str, *, ban: bool, actor: str) -> None:
    """The one place that removes someone. Every entry point (a host in the
    call, staff handling a report) calls this, so the log has every removal."""
    client, _ = sdk()
    try:
        # DELETE /v1/rooms/{room}/participants/{identity}[?ban=true]
        client.participants.remove(room, identity, ban=ban)
    except NotFoundError:
        raise HTTPException(404, "Not in the room any more") from None
    audit(action="ban" if ban else "remove", room=room, identity=identity, actor=actor)


class RemoveRequest(BaseModel):
    identity: str
    ban: bool = False


@app.post("/api/rooms/{room}/remove", status_code=204)
def remove(room: str, body: RemoveRequest, actor: str = Depends(host)) -> Response:
    remove_participant(room, body.identity, ban=body.ban, actor=actor)
    return Response(status_code=204)
# purpleume:excerpt end


@app.get("/api/rooms/{room}/participants")
def participants(room: str, _: str = Depends(host)) -> JSONResponse:
    client, _ = sdk()
    try:
        people = list(client.participants.list_all(room))
    except NotFoundError:
        people = []  # nobody is in the room, so it is not open
    rows = [{"identity": p.identity, "name": p.name, "joinedAt": p.joined_at.isoformat()} for p in people]
    return JSONResponse({"participants": rows}, headers={"cache-control": "no-store"})


# --- to try it: tokens for the join page ------------------------------------


class TokenRequest(BaseModel):
    room: str
    name: str
    passcode: str


def identity_from_name(name: str) -> str:
    # The same name gives the same identity, so a ban shows when someone comes
    # back. In your application the identity is your user id, from the session.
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


# --- webhook: participant.left confirms the removal -------------------------

# Deliveries can repeat. In your application, store handled event ids in your
# database (a unique index on the id is enough); this keeps the last ones in memory.
seen_events: "OrderedDict[str, None]" = OrderedDict()


@app.post("/webhooks/purpleume", status_code=204)
async def webhook(request: Request) -> Response:
    secret = env("PURPLEUME_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(500, "Set PURPLEUME_WEBHOOK_SECRET (see .env.example)")
    raw = await request.body()  # the signature covers these exact bytes
    try:
        event = verify_webhook(raw, request.headers.get("purpleume-signature", ""), secret)
    except WebhookSignatureError:
        return Response(status_code=400)
    if event.id in seen_events:
        return Response(status_code=204)
    seen_events[event.id] = None
    if len(seen_events) > 10_000:
        seen_events.popitem(last=False)

    data = event.data
    if event.type == "participant.left" and isinstance(data, ParticipantEventData) and data.reason in ("kicked", "banned"):
        # Mark the removal row as done here in your application.
        audit(action="removal_confirmed", room=data.room.name, identity=data.participant.identity, reason=data.reason)
    return Response(status_code=204)


# The pages: index.html (join a call) and host.html (remove people).
# On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port} to join, and http://localhost:{port}/host.html to remove people")
    uvicorn.run(app, host="127.0.0.1", port=port)
