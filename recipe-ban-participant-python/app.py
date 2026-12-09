# Remove and ban a participant, from your server.
#
# The recipe is ban() below: it writes the ban to your own list, then calls
# participants.remove(room, identity, ban=True). purpleUMe disconnects the
# person and refuses that identity in that room until the tokens issued for
# it expire; your list makes /api/token refuse them for as long as you chose,
# in that room or in every room. The page (public/index.html) is a call where
# a host has a Ban button on everyone else's tile.
import base64
import hashlib
import hmac
import json
import os
import re
import time
import urllib.request
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Optional

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from purpleume import AccessToken, Client, Grants, NotFoundError, PurpleumeError, RateLimitError, ValidationError

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

ALL_ROOMS = "*"
MAX_HOURS = 24 * 30
ROOM_RE = re.compile(r"^[a-z0-9][a-z0-9-]{2,63}$")
COOKIE = "ban-recipe-user"
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def audit(**fields: object) -> None:
    # One JSON line per ban or lift. In your application, insert a row with
    # the reason, so you can answer an appeal later.
    print(json.dumps({"time": int(time.time()), **fields}), flush=True)


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    body = err.detail if isinstance(err.detail, dict) else {"error": err.detail}
    return JSONResponse(body, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    status = 400 if isinstance(err, ValidationError) else 429 if isinstance(err, RateLimitError) else 502
    return JSONResponse({"error": f"{err.code}: {err.message}"}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


# --- configuration, read when a request needs it --------------------------


def api_secret() -> str:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise HTTPException(500, "Set PURPLEUME_API_SECRET (see .env.example)")
    return secret


@lru_cache(maxsize=1)
def purpleume(secret: str) -> tuple[Client, AccessToken]:
    return Client(secret), AccessToken(secret)


def sdk() -> tuple[Client, AccessToken]:
    try:
        return purpleume(api_secret())
    except ValidationError:
        raise HTTPException(500, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


def host_passcode() -> str:
    passcode = env("HOST_PASSCODE")
    if len(passcode) < 12:
        raise HTTPException(500, "Set HOST_PASSCODE to 12 or more characters")
    return passcode


def same(given: str, want: str) -> bool:
    # Hashing first makes both sides the same length for compare_digest.
    return hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(want.encode()).digest())


# Few passcode tries per address, so it cannot be found by trying. Counted in
# memory, per instance; put your platform's rate limiting in front for more.
tries: dict[str, list[float]] = {}


def allow(key: str, limit: int, window: float, now: Optional[float] = None) -> bool:
    now = time.time() if now is None else now
    recent = [t for t in tries.get(key, []) if t > now - window]
    tries[key] = recent + [now]
    return len(recent) < limit


def client_ip(request: Request) -> str:
    # Vercel and Railway put the client's address first in X-Forwarded-For.
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    return forwarded or (request.client.host if request.client else "unknown")


# --- who is asking: a signed cookie, and the host key ----------------------


def mac(*parts: str) -> str:
    digest = hmac.new(api_secret().encode(), "\n".join(parts).encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def identity_of(request: Request) -> tuple[str, Optional[str]]:
    """The identity of this browser, and a new cookie value when it had none
    (or a forged one). A ban needs an identity that stays the same when the
    person comes back; in your application it is your user id."""
    uid, _, sig = request.cookies.get(COOKIE, "").partition(".")
    if UUID_RE.match(uid) and hmac.compare_digest(sig, mac("user", uid)):
        return f"user-{uid}", None
    fresh = str(uuid.uuid4())
    return f"user-{fresh}", f"{fresh}.{mac('user', fresh)}"


def host_key(room: str, identity: str) -> str:
    """Proof that this identity joined this room as a host."""
    return mac("host", room, identity)


def require_host(request: Request, room: str, key: str) -> str:
    if not ROOM_RE.match(room):
        raise HTTPException(400, "room is required")
    identity, fresh = identity_of(request)
    if fresh or not hmac.compare_digest(key, host_key(room, identity)):
        raise HTTPException(403, "only a host of this room can do this")
    return identity


# --- your ban list: Upstash Redis, or memory on your computer ---------------


class MemoryBans:
    def __init__(self) -> None:
        self.bans: dict[str, str] = {}

    def put(self, field: str, value: str) -> None:
        self.bans[field] = value

    def get_many(self, fields: list[str]) -> list[Optional[str]]:
        return [self.bans.get(f) for f in fields]

    def all(self) -> list[tuple[str, str]]:
        return list(self.bans.items())

    def delete(self, fields: list[str]) -> None:
        for f in fields:
            self.bans.pop(f, None)


class RedisBans:
    """One Redis hash, "bans", through Upstash's REST API: one command per request."""

    def __init__(self, url: str, token: str) -> None:
        self.url, self.token = url, token

    def cmd(self, *args: str) -> object:
        req = urllib.request.Request(
            self.url,
            data=json.dumps(args).encode(),
            headers={"authorization": f"Bearer {self.token}", "content-type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as res:
            body = json.loads(res.read())
        if "error" in body:
            raise RuntimeError(f"Redis: {body['error']}")
        return body.get("result")

    def put(self, field: str, value: str) -> None:
        self.cmd("HSET", "bans", field, value)

    def get_many(self, fields: list[str]) -> list[Optional[str]]:
        return self.cmd("HMGET", "bans", *fields)  # type: ignore[return-value]

    def all(self) -> list[tuple[str, str]]:
        flat = self.cmd("HGETALL", "bans") or []
        return list(zip(flat[0::2], flat[1::2]))  # type: ignore[index]

    def delete(self, fields: list[str]) -> None:
        if fields:
            self.cmd("HDEL", "bans", *fields)


memory = MemoryBans()


def store() -> "MemoryBans | RedisBans":
    # The Upstash integration on Vercel sets KV_REST_API_*; a database created
    # on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
    url = env("UPSTASH_REDIS_REST_URL") or env("KV_REST_API_URL")
    token = env("UPSTASH_REDIS_REST_TOKEN") or env("KV_REST_API_TOKEN")
    if url and token:
        return RedisBans(url, token)
    if env("VERCEL"):
        # Each request can run in another instance: memory would forget bans.
        raise HTTPException(500, "Add an Upstash Redis database to the project (Storage in the Vercel dashboard)")
    return memory


def live(value: Optional[str], now: float) -> Optional[dict]:
    ban = json.loads(value) if value else None
    return ban if ban and ban["until"] > now else None


def active_ban(room: str, identity: str, now: Optional[float] = None) -> Optional[dict]:
    now = time.time() if now is None else now
    in_room, everywhere = store().get_many([f"{room}|{identity}", f"{ALL_ROOMS}|{identity}"])
    return live(in_room, now) or live(everywhere, now)


# --- the recipe -------------------------------------------------------------


class BanRequest(BaseModel):
    room: str
    hostKey: str
    identity: str
    hours: int = 24
    everywhere: bool = False
    reason: str = ""


@app.post("/api/ban")
def ban(body: BanRequest, request: Request) -> JSONResponse:
    by = require_host(request, body.room, body.hostKey)
    if body.identity == by:
        raise HTTPException(400, "you cannot ban yourself")
    if not 1 <= body.hours <= MAX_HOURS:
        raise HTTPException(400, f"hours: 1 to {MAX_HOURS}")
    room, identity = body.room, body.identity
    client, _ = sdk()

    # purpleume:excerpt start
    # 1. Your list first, so that a token request that arrives in between is
    #    already refused.
    now = time.time()
    until = now + body.hours * 3600
    scope = ALL_ROOMS if body.everywhere else room
    record = {"until": until, "everywhere": body.everywhere, "reason": body.reason[:200], "by": by, "at": now}
    store().put(f"{scope}|{identity}", json.dumps(record))

    # 2. purpleUMe disconnects them now and refuses this identity in this room
    #    until the tokens issued for it have expired.
    removed = True
    try:
        # DELETE /v1/rooms/{room}/participants/{identity}?ban=true
        client.participants.remove(room, identity, ban=True)
    except NotFoundError:
        removed = False  # not in the room now; your list still keeps them out
    audit(action="ban", room=scope, identity=identity, until=int(until), by=by, removed=removed)
    return JSONResponse({"identity": identity, "room": scope, "until": int(until * 1000), "removed": removed})
    # purpleume:excerpt end


class HostRequest(BaseModel):
    room: str
    hostKey: str


@app.post("/api/bans")
def bans(body: HostRequest, request: Request) -> JSONResponse:
    """The bans that apply to this room, for its hosts. Expired ones are deleted."""
    require_host(request, body.room, body.hostKey)
    now = time.time()
    out, expired = [], []
    for field, value in store().all():
        ban = live(value, now)
        if not ban:
            expired.append(field)
            continue
        room, _, identity = field.partition("|")
        if room in (body.room, ALL_ROOMS):
            out.append({"room": room, "identity": identity, "until": int(ban["until"] * 1000), "reason": ban["reason"]})
    store().delete(expired)
    return JSONResponse({"bans": out}, headers={"cache-control": "no-store"})


class UnbanRequest(HostRequest):
    identity: str
    everywhere: bool = False


@app.post("/api/unban", status_code=204)
def unban(body: UnbanRequest, request: Request) -> Response:
    """Lift a ban from your list. purpleUMe's own ban cannot be lifted early:
    it ends when the person's earlier tokens expire."""
    by = require_host(request, body.room, body.hostKey)
    scope = ALL_ROOMS if body.everywhere else body.room
    store().delete([f"{scope}|{body.identity}"])
    audit(action="unban", room=scope, identity=body.identity, by=by)
    return Response(status_code=204)


# --- tokens: refused while banned -------------------------------------------


class TokenRequest(BaseModel):
    room: str
    name: str
    passcode: Optional[str] = None
    hostKey: Optional[str] = None


@app.post("/api/token")
def token(body: TokenRequest, request: Request) -> JSONResponse:
    room, name = body.room.strip().lower(), body.name.strip()
    if not ROOM_RE.match(room):
        raise HTTPException(400, "room: 3 to 64 lowercase letters, digits or dashes")
    if not 1 <= len(name) <= 40 or any(ord(c) < 32 or ord(c) == 127 for c in name):
        raise HTTPException(400, "name: 1 to 40 characters")
    identity, fresh = identity_of(request)

    def answer(content: dict, status: int = 200) -> JSONResponse:
        res = JSONResponse(content, status_code=status, headers={"cache-control": "no-store"})
        if fresh:
            secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
            res.set_cookie(COOKIE, fresh, max_age=31536000, httponly=True, samesite="lax", secure=secure)
        return res

    # Your ban list first: no token at all for a banned identity.
    banned = active_ban(room, identity)
    if banned:
        return answer({"error": "banned", "until": int(banned["until"] * 1000), "everywhere": banned["everywhere"]}, 403)

    host = False
    if body.hostKey:
        host = hmac.compare_digest(body.hostKey, host_key(room, identity))  # the SDK reconnects: a host stays a host
    elif body.passcode:
        if not allow(f"passcode:{client_ip(request)}", 5, 600):
            raise HTTPException(429, "too many requests, slow down")
        if not same(body.passcode, host_passcode()):
            raise HTTPException(401, "wrong host passcode")
        host = True

    _, access_token = sdk()
    signed = access_token.mint(
        room=room,
        identity=identity,
        name=name,
        metadata=json.dumps({"role": "host" if host else "guest"}),
        # Short: purpleUMe's own ban lasts until the tokens issued for the
        # identity expire, and a short token lets this route decide again soon.
        ttl=600,
        grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
    )
    out = {"token": signed, "identity": identity, "role": "host" if host else "guest"}
    if host:
        out["hostKey"] = host_key(room, identity)
    return answer(out)


# The page. On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port)
