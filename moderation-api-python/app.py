# The whole server: FastAPI routes that read and change the moderation
# settings, list incidents, and remove or ban a participant. Vercel finds
# `app` here; the Dockerfile runs it with uvicorn.
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse, Response
from purpleume import APIConnectionError, APIError, Client
from starlette.concurrency import run_in_threadpool

from rules import authorized, incident_query, region_param, settings_patch, valid_identity, valid_room

load_dotenv(Path(__file__).with_name(".env"))
log = logging.getLogger("uvicorn.error")


class ConfigError(Exception):
    """A missing setting. Answered with a 500 that says what to do."""


class Unauthorized(Exception):
    """No passcode, or the wrong one. Answered with a 401."""


def client_from_env() -> Callable[[], Client]:
    """The REST client with the API key secret, made on first use. It never leaves this server."""
    made: list[Client] = []

    def get() -> Client:
        if not made:
            secret = os.environ.get("PURPLEUME_API_SECRET", "")
            if not secret:
                raise ConfigError("Set PURPLEUME_API_SECRET (see .env.example).")
            made.append(Client(secret))
        return made[0]

    return get


def create_app(client: Callable[[], Any], passcode: Optional[str]) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(ConfigError)
    def config_error(request: Request, err: ConfigError) -> JSONResponse:
        log.error(str(err))
        return JSONResponse({"error": str(err)}, status_code=500)

    @app.exception_handler(APIError)
    def api_error(request: Request, err: APIError) -> JSONResponse:
        # purpleUMe refused: pass on its code (not_found, forbidden,
        # payment_method_required, ...). Its 5xx becomes 502.
        status = err.status or 502
        body = {"error": err.code, "message": err.message, "requestId": err.request_id}
        return JSONResponse(body, status_code=502 if status >= 500 else status)

    @app.exception_handler(APIConnectionError)
    def connection_error(request: Request, err: APIConnectionError) -> JSONResponse:
        return JSONResponse({"error": err.code, "message": "purpleUMe could not be reached."}, status_code=502)

    # For the platform's health check. Answers without the passcode and
    # without calling purpleUMe.
    @app.get("/healthz")
    def healthz() -> dict[str, bool]:
        return {"ok": True}

    def staff_only(authorization: Optional[str] = Header(default=None)) -> None:
        if not passcode or len(passcode) < 12:
            raise ConfigError("Set ADMIN_PASSCODE to at least 12 characters (see .env.example).")
        if not authorized(authorization, passcode):
            raise Unauthorized()

    @app.exception_handler(Unauthorized)
    def unauthorized(request: Request, err: Unauthorized) -> JSONResponse:
        return JSONResponse({"error": "unauthorized"}, status_code=401, headers={"www-authenticate": "Bearer"})

    # Everything else is for staff with the passcode.
    staff = APIRouter(dependencies=[Depends(staff_only)])

    @staff.get("/moderation/settings")
    def get_settings() -> dict[str, Any]:
        # .raw is the JSON as the REST API sent it.
        return client().moderation.get_settings().raw

    @staff.patch("/moderation/settings")
    async def update_settings(request: Request) -> Any:
        try:
            body = await request.json()
        except ValueError:
            body = None
        patch = settings_patch(body)
        if isinstance(patch, str):
            return JSONResponse({"error": patch}, status_code=400)
        # The SDK's client blocks: run it off the event loop, as FastAPI does for plain def routes.
        settings = await run_in_threadpool(lambda: client().moderation.update_settings(**patch))
        audit(request, "update_settings", {"patch": body})
        return settings.raw

    # purpleume:excerpt start
    @staff.get("/moderation/incidents")
    def list_incidents(request: Request) -> Any:
        q = incident_query(request.query_params)
        if isinstance(q, str):
            return JSONResponse({"error": q}, status_code=400)
        page = client().moderation.list_incidents(**q)
        return {"data": [i.raw for i in page.data], "nextCursor": page.next_cursor}

    @staff.delete("/rooms/{room}/participants/{identity}")
    def remove_participant(request: Request, room: str, identity: str, ban: str = "", region: str = "") -> Response:
        r = region_param(region)
        if not valid_room(room) or not valid_identity(identity):
            return JSONResponse({"error": "not_found"}, status_code=404)
        if r is False:
            return JSONResponse({"error": "region: that is not a region."}, status_code=400)
        banned = ban in ("true", "1")
        client().participants.remove(room, identity, ban=banned, region=r or None)
        audit(request, "ban" if banned else "remove", {"room": room, "identity": identity, "region": r or None})
        return Response(status_code=204)
    # purpleume:excerpt end

    app.include_router(staff)
    return app


def audit(request: Request, action: str, details: dict[str, Any]) -> None:
    """Writes what a caller changed to the log, as one JSON line. Keep this in
    a database in your service, with who did it and why (see the README)."""
    line = {"event": "admin_action", "action": action, **details}
    line["ip"] = request.client.host if request.client else None
    line["at"] = datetime.now(timezone.utc).isoformat()
    print(json.dumps(line), flush=True)


app = create_app(client_from_env(), os.environ.get("ADMIN_PASSCODE"))

if not os.environ.get("PURPLEUME_API_SECRET"):
    log.warning("PURPLEUME_API_SECRET is not set: every route but /healthz answers 500.")
if len(os.environ.get("ADMIN_PASSCODE", "")) < 12:
    log.warning("ADMIN_PASSCODE is not set or shorter than 12 characters: every route but /healthz answers 500.")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT") or 3000))
