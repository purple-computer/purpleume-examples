# The whole backend: it serves the page, signs connection tokens and receives webhooks.
import logging
import os
import sys
from collections import OrderedDict
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from purpleume import (
    AccessToken,
    Grants,
    ModerationFlaggedData,
    ModerationPausedData,
    ModerationResumedData,
    ParticipantEventData,
    ValidationError,
    WebhookSignatureError,
    verify_webhook,
)

load_dotenv(Path(__file__).with_name(".env"))
log = logging.getLogger("uvicorn.error")

api_secret = os.environ.get("PURPLEUME_API_SECRET", "")
webhook_secret = os.environ.get("PURPLEUME_WEBHOOK_SECRET", "")
port = int(os.environ.get("PORT") or 3000)
if not api_secret:
    sys.exit("Set PURPLEUME_API_SECRET in .env (see .env.example).")

# Tokens are signed locally, without a request to purpleUMe.
access_token = AccessToken(api_secret)

# /token has no sign-in, so it answers this computer only. A request that came
# through a tunnel or a proxy (ngrok, cloudflared, a reverse proxy) arrives
# from 127.0.0.1 too; these headers give it away.
PROXY_HEADERS = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "cf-connecting-ip", "true-client-ip", "via"]


def from_this_computer(request: Request) -> bool:
    addr = request.client.host if request.client else ""
    addr = addr.removeprefix("::ffff:")
    return (addr == "::1" or addr.startswith("127.")) and not any(h in request.headers for h in PROXY_HEADERS)


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def json(status: int, body: dict[str, str]) -> JSONResponse:
    return JSONResponse(body, status_code=status, headers={"cache-control": "no-store"})


# purpleume:excerpt start
@app.get("/token")
def token(request: Request, identity: str = "") -> JSONResponse:
    if not from_this_computer(request):
        return json(403, {"error": "this example answers this computer only"})
    try:
        # Whoever gets a token can join. In your application, check who is
        # signed in here and take the identity from the session, not the URL.
        signed = access_token.mint(
            room="quickstart",
            identity=identity,
            ttl=600,  # seconds to join; people already in the call stay connected
            # Written out: a token without grants allows everything.
            grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
        )
    except ValidationError as err:
        return json(400, {"error": str(err)})
    return json(200, {"token": signed})
# purpleume:excerpt end


# Deliveries can repeat. This remembers the last event ids in memory; in your
# application, store them in your database (a unique index on the id is enough).
seen_events: "OrderedDict[str, None]" = OrderedDict()


@app.post("/webhooks/purpleume")
async def webhook(request: Request) -> Response:
    if not webhook_secret:
        log.error("Set PURPLEUME_WEBHOOK_SECRET in .env (see .env.example).")
        return Response(status_code=500)
    # The signature covers the exact bytes, so read the raw body: no Pydantic
    # model and no request.json() for this route.
    raw = await request.body()
    try:
        event = verify_webhook(raw, request.headers.get("purpleume-signature", ""), webhook_secret)
    except WebhookSignatureError:
        return Response(status_code=400)

    if event.id in seen_events:
        return Response(status_code=204)
    seen_events[event.id] = None
    if len(seen_events) > 10_000:
        seen_events.popitem(last=False)

    # Answer within 10 seconds; do slow work after responding.
    data = event.data
    if isinstance(data, ParticipantEventData):
        log.info("%s %s", event.type, data.participant.identity)
    elif isinstance(data, ModerationFlaggedData):
        log.info("%s %s %s %s", event.type, data.participant.identity, data.category, data.action)
    elif isinstance(data, ModerationPausedData):
        # The account's moderation stopped: video is not analysed until it resumes.
        resumes = data.resumes_at.isoformat() if data.resumes_at else "unknown"
        log.info("%s %s, resumes at %s", event.type, data.reason, resumes)
    elif isinstance(data, ModerationResumedData):
        log.info("%s %s", event.type, data.reason)
    else:  # new event types can appear
        log.info("%s", event.type)
    return Response(status_code=204)


# The page: index.html, app.js and style.css.
app.mount("/", StaticFiles(directory=Path(__file__).with_name("public"), html=True), name="public")

if __name__ == "__main__":
    print(f"Open http://localhost:{port} in two tabs")
    # Only this computer can reach the server: /token has no sign-in.
    uvicorn.run(app, host="127.0.0.1", port=port)
