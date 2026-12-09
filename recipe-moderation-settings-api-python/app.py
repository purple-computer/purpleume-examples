# Read and change the project's moderation settings from your server.
#
# The recipe: moderation.get_settings() reads them (GET /v1/moderation/settings),
# changes() compares them with a preset file in presets/, and apply_preset()
# sends only what differs with moderation.update_settings() (PATCH, where the
# members and categories you leave out keep their value). This file serves a
# page for on-call staff; settings.py does the same from a terminal or CI.
import hashlib
import hmac
import json
import os
import time
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal, Optional

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError as BadPreset
from purpleume import Client, ModerationSettings, PurpleumeError, RateLimitError, ValidationError

HERE = Path(__file__).parent
PRESETS = HERE / "presets"
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


def audit(**fields: object) -> None:
    # One JSON line per change: who, which preset, what changed.
    print(json.dumps({"time": int(time.time()), **fields}), flush=True)


class ConfigError(Exception):
    pass


@lru_cache(maxsize=1)
def make_client(secret: str) -> Client:
    return Client(secret)


def client() -> Client:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise ConfigError("Set PURPLEUME_API_SECRET (see .env.example)")
    try:
        return make_client(secret)
    except ValidationError:
        raise ConfigError("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


# --- the preset files -------------------------------------------------------

Category = Literal["sexual", "violence", "dangerous"]
CATEGORIES: tuple[Category, ...] = ("sexual", "violence", "dangerous")
Action = Literal["notify", "blur", "block", "disconnect"]
Threshold = Annotated[float, Field(ge=0.5, le=0.99)]


class Preset(BaseModel):
    """A file in presets/. The names are those of the REST API; a member you
    leave out is not compared and not changed. A typo fails here, before any
    request is sent."""

    model_config = ConfigDict(extra="forbid")

    enabled: Optional[bool] = None
    actions: Optional[dict[Category, Action]] = None
    thresholds: Optional[dict[Category, Threshold]] = None
    sources: Optional[list[Literal["camera", "screen"]]] = None
    failMode: Optional[Literal["open", "closed"]] = None
    # fixed needs a paid plan (Pro or above); the Free plan refuses it.
    mode: Optional[Literal["auto", "fixed"]] = None


def preset_names() -> list[str]:
    return sorted(p.stem for p in PRESETS.glob("*.json"))


def load_preset(path: Path) -> Preset:
    return Preset.model_validate_json(path.read_text(encoding="utf-8"))


def as_preset(live: ModerationSettings) -> Preset:
    """The live settings in the shape of a preset file, to save as one. A
    category that was never set has the documented default (notify, 0.8), and
    sources default to both."""
    return Preset(
        enabled=live.enabled,
        actions={c: live.actions.get(c, "notify") for c in CATEGORIES},
        thresholds={c: live.thresholds.get(c, 0.8) for c in CATEGORIES},
        sources=live.sources if live.sources is not None else ["camera", "screen"],
        failMode=live.fail_mode,
        mode=live.mode,
    )


# purpleume:excerpt start
def changes(live: ModerationSettings, want: Preset) -> dict[str, object]:
    """What PATCH /v1/moderation/settings has to send to make live look like
    want: the members that differ, and in actions and thresholds only the
    categories that differ."""
    now = as_preset(live)
    out: dict[str, object] = {}
    for key in ("enabled", "sources", "failMode", "mode"):
        value = getattr(want, key)
        if value is not None and value != getattr(now, key):
            out[key] = value
    for key in ("actions", "thresholds"):
        wanted = getattr(want, key) or {}
        current = getattr(now, key) or {}
        diff = {c: v for c, v in wanted.items() if current.get(c) != v}
        if diff:
            out[key] = diff
    return out


def apply_changes(diff: dict[str, object]) -> ModerationSettings:
    """Send one PATCH with only the changed members. They apply to rooms in
    progress within seconds; mode applies to rooms opened afterwards."""
    return client().moderation.update_settings(
        enabled=diff.get("enabled"),
        actions=diff.get("actions"),
        thresholds=diff.get("thresholds"),
        sources=diff.get("sources"),
        fail_mode=diff.get("failMode"),
        mode=diff.get("mode"),
    )
# purpleume:excerpt end


# --- the page's API ----------------------------------------------------------


def admin(authorization: str = Header("")) -> str:
    """Who may change moderation. The passcode stands in for your sign-in: in
    your application, check your staff's own accounts and role."""
    expected = env("ADMIN_PASSCODE")
    if len(expected) < 12:
        raise HTTPException(500, "Set ADMIN_PASSCODE to 12 or more characters")
    given = authorization.removeprefix("Bearer ")
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise HTTPException(401, "Wrong passcode")
    return "admin"


def preset(name: str) -> Preset:
    if name not in preset_names():
        raise HTTPException(404, f"No preset {name}; the presets are {', '.join(preset_names())}")
    try:
        return load_preset(PRESETS / f"{name}.json")
    except BadPreset as err:
        raise HTTPException(500, f"presets/{name}.json: {err}") from None


def no_store(body: object) -> JSONResponse:
    return JSONResponse(body, headers={"cache-control": "no-store"})


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(ConfigError)
def config_error(_: Request, err: ConfigError) -> JSONResponse:
    return JSONResponse({"error": str(err)}, status_code=500, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    # invalid_request: the API refused a value, for example mode fixed on the Free plan.
    status = 400 if isinstance(err, ValidationError) or err.status == 400 else 429 if isinstance(err, RateLimitError) else 502
    return JSONResponse({"error": f"{err.code}: {err.message}"}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


@app.get("/api/settings", dependencies=[Depends(admin)])
def settings() -> JSONResponse:
    live = client().moderation.get_settings()
    return no_store({"settings": as_preset(live).model_dump(), "presets": preset_names()})


@app.get("/api/presets/{name}/changes", dependencies=[Depends(admin)])
def preview(name: str) -> JSONResponse:
    want = preset(name)
    return no_store({"changes": changes(client().moderation.get_settings(), want)})


@app.post("/api/presets/{name}/apply")
def apply(name: str, actor: str = Depends(admin)) -> JSONResponse:
    want = preset(name)
    diff = changes(client().moderation.get_settings(), want)
    if diff:
        live = apply_changes(diff)
        audit(action="moderation_settings", preset=name, changes=diff, actor=actor)
    else:
        live = client().moderation.get_settings()
    return no_store({"changes": diff, "settings": as_preset(live).model_dump()})


# The page: index.html.
# On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port)
