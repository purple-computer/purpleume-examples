"""The webhook endpoint and the scheduled catch-up, in one FastAPI app.

    POST /webhooks/purpleume   verified deliveries, handled once
    GET  /api/catchup          runs catch_up(); called by Vercel Cron, or by
                               the app itself every POLL_INTERVAL seconds
    GET  /api/status           counts and times only
    GET  /healthz

Both paths go through handle_once(), so an event that came by webhook is not
handled again by the catch-up, and the other way round.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import json
import logging
import os
import time
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from purpleume import Client, PurpleumeError, ValidationError, WebhookSignatureError, verify_webhook

from catchup import catch_up, handle_once, start_time
from store import open_store

load_dotenv(Path(__file__).parent / ".env")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("app")


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


@lru_cache(maxsize=1)
def store() -> Any:
    return open_store(dict(os.environ))


def client() -> Client:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise HTTPException(500, "Set PURPLEUME_API_SECRET (see .env.example)")
    try:
        return Client(secret)
    except ValidationError:
        raise HTTPException(500, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


last_run: dict = {}
lock = asyncio.Lock()  # one catch-up at a time in this process


async def run_catch_up() -> dict:
    global last_run
    async with lock:
        c = client()
        try:
            result = await asyncio.to_thread(catch_up, c, store())
        finally:
            c.close()
    last_run = {"at": int(time.time()), **result.summary()}
    log.info("catch-up %s", json.dumps(last_run))
    return last_run


async def poll(every: int) -> None:
    while True:
        try:
            await run_catch_up()
        except Exception as e:  # keep the loop alive; the next run tries again
            log.warning("catch-up failed: %s", e)
        await asyncio.sleep(every)


@contextlib.asynccontextmanager
async def lifespan(_: FastAPI):
    # On a server that keeps running (Railway, Docker), POLL_INTERVAL makes
    # the app catch up by itself. On Vercel, Cron calls /api/catchup instead.
    every = int(env("POLL_INTERVAL") or 0)
    task = asyncio.create_task(poll(every)) if every >= 10 and env("PURPLEUME_API_SECRET") else None
    yield
    if task:
        task.cancel()


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    return JSONResponse({"error": "%s: %s" % (err.code, err.message)}, status_code=502, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict:
    return {"ok": True}


def cron_allowed(authorization: str) -> None:
    """Vercel Cron sends Authorization: Bearer $CRON_SECRET. Anyone else who
    knows the secret may start a run too, for example after an incident."""
    expected = env("CRON_SECRET")
    if len(expected) < 16:
        raise HTTPException(500, "Set CRON_SECRET to 16 or more characters")
    given = authorization.removeprefix("Bearer ")
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise HTTPException(401, "Wrong CRON_SECRET")


@app.get("/api/catchup")
async def catchup_route(authorization: str = Header("")) -> JSONResponse:
    cron_allowed(authorization)
    return JSONResponse(await run_catch_up(), headers={"cache-control": "no-store"})


@app.get("/api/status")
def status() -> JSONResponse:
    # Counts and times only: no room names or identities.
    s = store()
    return JSONResponse(
        {"caughtUpTo": s.position() or None, "nextCatchUpFrom": start_time(s, time.time()), "remembered": s.count(),
         "lastCatchUp": last_run or None, "webhook": bool(env("PURPLEUME_WEBHOOK_SECRET"))},
        headers={"cache-control": "no-store"},
    )


@app.post("/webhooks/purpleume")
async def webhook(request: Request, purpleume_signature: Optional[str] = Header(None)) -> Response:
    secret = env("PURPLEUME_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(404, "not found")
    body = await request.body()  # the raw bytes: the signature covers them exactly
    try:
        event = verify_webhook(body, purpleume_signature or "", secret)
    except WebhookSignatureError:
        raise HTTPException(400, "invalid signature") from None
    try:
        # A webhook does not move the position: an event missed before this
        # one must still be read by the catch-up.
        await asyncio.to_thread(handle_once, store(), event, "webhook")
    except Exception:
        log.exception("handler failed for %s", event.id)
        raise HTTPException(500, "handler failed: purpleUMe will retry") from None
    return Response(status_code=204)


if __name__ == "__main__":
    import uvicorn

    port = int(env("PORT") or 3000)
    print("Listening on http://localhost:%d" % port)
    uvicorn.run(app, host="127.0.0.1", port=port)
