# Short-lived connection tokens, and a page that fetches the next one before
# the current one expires.
#
# POST /api/token mints a token for the signed-in user's room with a ttl of a
# few minutes (AccessToken.mint, signed locally). The page asks for a new one
# when three quarters of the ttl have passed and hands it to the SDK through
# getToken, which the SDK calls when it reconnects after the first token has
# expired. When the session ends, the next refresh is refused and the page
# leaves the room, so access ends within one ttl.
import base64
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
from fastapi import Cookie, Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from purpleume import AccessToken, Grants, PurpleumeError, ValidationError

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

SESSION_COOKIE = "session"
SESSION_SECONDS = 8 * 3600


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def token_ttl() -> int:
    raw = env("TOKEN_TTL_SECONDS") or "300"
    if not raw.isdigit() or not 60 <= int(raw) <= 86400:
        raise HTTPException(500, "TOKEN_TTL_SECONDS must be a number of seconds from 60 to 86400")
    return int(raw)


@lru_cache(maxsize=1)
def make_access_token(secret: str) -> AccessToken:
    return AccessToken(secret)


def access_token() -> AccessToken:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise HTTPException(500, "Set PURPLEUME_API_SECRET (see .env.example)")
    try:
        return make_access_token(secret)
    except ValidationError:
        raise HTTPException(500, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


def passcode() -> str:
    value = env("ROOM_PASSCODE")
    if len(value) < 12:
        raise HTTPException(500, "Set ROOM_PASSCODE to 12 or more characters")
    return value


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    status = 400 if isinstance(err, ValidationError) else 502
    return JSONResponse({"error": f"{err.code}: {err.message}"}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


# --- a mock sign-in: a signed cookie --------------------------------------
# Replace this part with your own sign-in. The cookie is signed with a key
# made from ROOM_PASSCODE, so changing the passcode signs everyone out.


def _sign(payload: bytes) -> str:
    key = hashlib.sha256(b"session-cookie:" + passcode().encode()).digest()
    return base64.urlsafe_b64encode(hmac.new(key, payload, hashlib.sha256).digest()).decode().rstrip("=")


def make_session(user: dict[str, object]) -> str:
    payload = base64.urlsafe_b64encode(json.dumps(user, separators=(",", ":")).encode()).decode().rstrip("=")
    return f"{payload}.{_sign(payload.encode())}"


def read_session(cookie: str) -> dict[str, object] | None:
    payload, _, signature = cookie.partition(".")
    if not payload or not hmac.compare_digest(signature, _sign(payload.encode())):
        return None
    user = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    return user if isinstance(user, dict) and int(user.get("exp", 0)) > time.time() else None


def current_user(session: str = Cookie("")) -> dict[str, object]:
    """The signed-in user, or 401. In your application, load the user from
    your own session here."""
    user = read_session(session) if session else None
    if user is None:
        raise HTTPException(401, "Sign in first")
    return user


class SignIn(BaseModel):
    name: str
    room: str
    passcode: str


@app.post("/api/sign-in")
def sign_in(body: SignIn, request: Request) -> JSONResponse:
    expected = passcode()
    if not hmac.compare_digest(hashlib.sha256(body.passcode.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise HTTPException(401, "Wrong passcode")
    identity = re.sub(r"[^a-z0-9]+", "-", body.name.lower()).strip("-")[:32]
    if not identity:
        raise HTTPException(400, "Type a name with letters or digits")
    if not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", body.room):
        raise HTTPException(400, "room must be 1-128 characters of A-Z a-z 0-9 _ . : -")
    # The room is the user's membership: /api/token mints for this room only.
    user = {"identity": identity, "name": body.name.strip()[:64], "room": body.room, "exp": int(time.time()) + SESSION_SECONDS}
    res = JSONResponse({k: user[k] for k in ("identity", "name", "room")}, headers={"cache-control": "no-store"})
    https = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    res.set_cookie(SESSION_COOKIE, make_session(user), max_age=SESSION_SECONDS, httponly=True, samesite="strict", secure=https)
    return res


@app.post("/api/sign-out")
def sign_out() -> JSONResponse:
    res = JSONResponse({"ok": True}, headers={"cache-control": "no-store"})
    res.delete_cookie(SESSION_COOKIE)
    return res


@app.get("/api/me")
def me(session: str = Cookie("")) -> JSONResponse:
    user = read_session(session) if session else None
    body = {k: user[k] for k in ("identity", "name", "room")} if user else None
    return JSONResponse({"user": body}, headers={"cache-control": "no-store"})


# --- the recipe -------------------------------------------------------------


class TokenRequest(BaseModel):
    room: str


@app.post("/api/token")
def token(body: TokenRequest, user: dict[str, object] = Depends(current_user)) -> JSONResponse:
    # Which room: only the one the user belongs to. In your application, look
    # the membership and the role up in your database.
    if body.room != user["room"]:
        raise HTTPException(403, "You are not a member of this room")
    ttl = token_ttl()
    signed = access_token().mint(
        room=str(user["room"]),
        identity=str(user["identity"]),  # the same identity every time, so a refresh keeps the participant
        name=str(user["name"]),
        ttl=ttl,
        grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
    )
    print(json.dumps({"time": int(time.time()), "action": "token", "identity": user["identity"], "room": user["room"], "ttl": ttl}), flush=True)
    return JSONResponse({"token": signed, "ttl": ttl}, headers={"cache-control": "no-store"})


# The page: index.html.
# On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port} in two tabs")
    uvicorn.run(app, host="127.0.0.1", port=port)
