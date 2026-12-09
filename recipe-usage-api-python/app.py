# Read your project's usage from the REST API, for your own dashboard.
#
# The recipe is read_usage() below: usage.get(from_date=..., to_date=...,
# granularity="day" or "month") returns participant minutes and moderation
# minutes per day or month (GET /v1/usage), and free_tier says how much of the
# account's free allowance the current billing period has used, in dollars.
# The page and the CSV are for people; GET /api/usage is for your own tools.
import csv
import datetime as dt
import hashlib
import hmac
import io
import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from purpleume import Client, PurpleumeError, RateLimitError, UsageReport, ValidationError

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

MAX_DAYS = 92  # the longest range one request to GET /v1/usage covers


def env(name: str) -> str:
    return os.environ.get(name, "").strip()


@lru_cache(maxsize=1)
def make_client(secret: str) -> Client:
    return Client(secret)


def client() -> Client:
    secret = env("PURPLEUME_API_SECRET")
    if not secret:
        raise HTTPException(500, "Set PURPLEUME_API_SECRET (see .env.example)")
    try:
        return make_client(secret)
    except ValidationError:
        raise HTTPException(500, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)") from None


def admin(authorization: str = Header("")) -> None:
    """Who may read the usage. The passcode stands in for your sign-in: in your
    application, put this behind your staff's own accounts."""
    expected = env("ADMIN_PASSCODE")
    if len(expected) < 12:
        raise HTTPException(500, "Set ADMIN_PASSCODE to 12 or more characters")
    given = authorization.removeprefix("Bearer ")
    # Hashing first makes both sides the same length for compare_digest.
    if not hmac.compare_digest(hashlib.sha256(given.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
        raise HTTPException(401, "Wrong passcode")


@app.exception_handler(HTTPException)
def http_error(_: Request, err: HTTPException) -> JSONResponse:
    return JSONResponse({"error": err.detail}, status_code=err.status_code, headers={"cache-control": "no-store"})


@app.exception_handler(PurpleumeError)
def purpleume_error(_: Request, err: PurpleumeError) -> JSONResponse:
    status = 400 if isinstance(err, ValidationError) else 429 if isinstance(err, RateLimitError) else 502
    return JSONResponse({"error": f"{err.code}: {err.message}"}, status_code=status, headers={"cache-control": "no-store"})


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


# --- the recipe -------------------------------------------------------------


def date_range(from_: str, to: str, today: dt.date) -> tuple[dt.date, dt.date]:
    """The dates asked for, in UTC. Without them: the last 30 days, today included."""
    try:
        end = dt.date.fromisoformat(to) if to else today
        start = dt.date.fromisoformat(from_) if from_ else end - dt.timedelta(days=29)
    except ValueError:
        raise HTTPException(400, "Dates are YYYY-MM-DD") from None
    if start > end:
        raise HTTPException(400, "from is after to")
    if (end - start).days > MAX_DAYS:
        raise HTTPException(400, f"Ask for at most {MAX_DAYS} days at a time")
    return start, end


# purpleume:excerpt start
def read_usage(start: dt.date, end: dt.date, granularity: str) -> UsageReport:
    # Both dates are inclusive. Today's row grows until the day ends (UTC).
    return client().usage.get(from_date=start, to_date=end, granularity=granularity)


def report_json(report: UsageReport) -> dict[str, object]:
    free = report.free_tier
    return {
        "from": report.from_date.isoformat(),
        "to": report.to_date.isoformat(),
        "granularity": report.granularity,
        "rows": [
            {"period": r.period, "participantMinutes": r.participant_minutes, "moderationMinutes": r.moderation_minutes}
            for r in report.data
        ],
        "totals": {
            "participantMinutes": report.totals.participant_minutes,
            "moderationMinutes": report.totals.moderation_minutes,
        },
        # The account's current billing period, all its projects together.
        # Amounts are US dollars as strings ("12.34"), as the API sends them.
        "freeTier": None
        if free is None
        else {
            "plan": free.plan,
            "periodStart": free.period_start.isoformat() if free.period_start else None,
            "periodEnd": free.period_end.isoformat() if free.period_end else None,
            "usedUsd": free.used_usd,
            "allowanceUsd": free.allowance_usd,
            "baseAllowanceUsd": free.base_allowance_usd,
            "betaCreditUsd": free.alpha_credit_usd,
            "allowanceExceeded": free.allowance_exceeded,
            "billableUsd": free.billable_usd,
            "spendingLimitUsd": free.spending_limit_usd,
            "spendingLimitReached": free.spending_limit_reached,
        },
    }
# purpleume:excerpt end


Granularity = Literal["day", "month"]


@app.get("/api/usage", dependencies=[Depends(admin)])
def usage(from_: str = Query("", alias="from"), to: str = "", granularity: Granularity = "day") -> JSONResponse:
    start, end = date_range(from_, to, dt.datetime.now(dt.timezone.utc).date())
    return JSONResponse(report_json(read_usage(start, end, granularity)), headers={"cache-control": "no-store"})


@app.get("/api/usage.csv", dependencies=[Depends(admin)])
def usage_csv(from_: str = Query("", alias="from"), to: str = "", granularity: Granularity = "day") -> Response:
    start, end = date_range(from_, to, dt.datetime.now(dt.timezone.utc).date())
    report = read_usage(start, end, granularity)
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["period", "participant_minutes", "moderation_minutes"])
    for r in report.data:
        writer.writerow([r.period, r.participant_minutes, r.moderation_minutes])
    name = f"purpleume-usage-{start}-{end}.csv"
    return Response(
        out.getvalue(),
        media_type="text/csv",
        headers={"content-disposition": f'attachment; filename="{name}"', "cache-control": "no-store"},
    )


# The page: index.html.
# On Vercel the CDN serves public/ by itself; elsewhere this app does.
if (HERE / "public").is_dir():
    app.mount("/", StaticFiles(directory=HERE / "public", html=True), name="public")

if __name__ == "__main__":
    port = int(env("PORT") or 3000)
    print(f"Open http://localhost:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port)
