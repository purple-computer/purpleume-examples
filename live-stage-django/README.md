# Live broadcast with audience participation in Django

The [live-stage](../live-stage/) example written as a Django project. A host goes live from the browser or from OBS, and viewers watch. A viewer can raise a hand; the host brings them on stage, where they are on camera for everyone, and sends them back to the audience afterwards. purpleUMe checks the video of the host and of everyone on stage, and blurs or hides what it flags. Raised hands and the stage are rows in Django's database; the views mint tokens and remove guests with the [`purpleume`](https://pypi.org/project/purpleume/) package, and the pages join with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) from a CDN.

**On the Pro plan, the free allowance and the beta credit cover about 41 hours a month of a broadcast to 24 viewers during the beta** (25 people, the host's video moderated), or about 33 hours with one guest on stage; after the beta, the free allowance alone covers about 20 hours, or 16 with a guest. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`stage/purpleume.py`](stage/purpleume.py) | The tokens (view-only for viewers, publishing for the host, OBS and the guests on stage) and sending a guest back with `participants.remove(..., ban=True)` |
| [`stage/models.py`](stage/models.py) | `Viewer`: audience, hand up or on stage, with the stage identity of the current turn; bringing on stage in a transaction |
| [`stage/views.py`](stage/views.py) | The viewer's endpoints (`/api/join`, `/api/token`, `/api/me`, `/api/hand`, `/api/leave-stage`) and the host's (`/api/host/...`) |
| [`stage/web.py`](stage/web.py) | Request bodies, the passcode check and rate limits in Django's cache |
| [`stage/static/stage/watch.js`](stage/static/stage/watch.js) | The viewer's page: watching, raising a hand, and joining again on stage and back |
| [`stage/static/stage/host.js`](stage/static/stage/host.js) | The host's page at `/host`: sign-in, going live, the OBS settings, raised hands and the stage |
| [`stage/static/stage/stage.js`](stage/static/stage/stage.js) | The video tiles, with what moderation is doing to each |
| [`stage/templates/stage/base.html`](stage/templates/stage/base.html) | The import map that pins the browser SDK and its hash |
| [`stage/tests/test_stage.py`](stage/tests/test_stage.py) | Tests of the tokens, the hands, the stage and the host's sign-in |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise for the page scripts), its start script, and the Render and Railway settings |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-stage-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   python manage.py migrate
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the server:

   ```sh
   python manage.py runserver
   ```

4. Open http://localhost:8000/host, sign in with the passcode and click **Go live with camera**.
5. Open http://localhost:8000 in a private window, type a name and click **Watch**. Click **Raise hand**. On the host's page, click **Bring on stage**: the viewer's camera comes on and everyone sees them. **Send back** returns them to the audience.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the session cookie, so they are the same viewer; open more viewers in other browsers or private windows.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `live-stage-django/render.yaml`. Render asks for the API key secret and the host passcode, generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service's host name is allowed automatically.

### On Railway

Create a service from this repository with the root directory `live-stage-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `DJANGO_SECRET_KEY` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## How it works

1. **One room.** Everyone joins the room `live-stage`. The server decides the room, the identity and what each token allows; the browser never sends any of them.
2. **The host** signs in with the passcode at `/host`. The view checks it, renews the session key and keeps a flag in Django's session for 12 hours; only with that flag does it give out the host's token, which may publish a camera and a microphone.
3. **Viewers** get a random id (`v-<uuid>`) in the session, and a token with `Grants(publish=False, subscribe=True, sources=[])`. They can watch, and nothing they send is accepted.
4. **Raise hand.** The page tells `/api/hand`, and from then on asks `/api/me` every 2 seconds. A hand whose page stops asking for 20 seconds disappears from the host's list. The host's page reads the list every 2 seconds.
5. **Bring on stage.** A token's grants are fixed when the participant joins. So the server marks the viewer as on stage, and their page, on its next question, leaves the room, asks `/api/token` for a new token that can publish, and joins again with it. Each turn on stage has its own identity (`<viewer id>.stage-<random>`). The stage takes three guests at a time; the check and the move run in one transaction.
6. **Send back.** The server marks the guest as back in the audience, then removes their stage identity from the room with `participants.remove(ROOM, identity, ban=True)`. The page sees that it was removed, asks for a token again, gets a view-only one and joins again to watch. The ban keeps the stage identity out of the room until its token expires, so a stage token the page still holds cannot put the guest back on stage. A guest can also click **Leave the stage**.
7. **Moderation.** The tokens of the host, of the OBS broadcast and of the guests on stage turn moderation on for that participant's video (`moderation=True`), whatever the project's default is. Viewers publish nothing, so there is nothing to check. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, the person's own preview included, and the tile says so. A guest removed by a moderation `disconnect` action goes back to the audience. While your account's moderation is paused, the page says that video is not being checked.
8. **CSRF and limits.** The pages set the `csrftoken` cookie and the scripts send it in the `X-CSRFToken` header. Every endpoint counts requests per viewer and per IP address in Django's cache, and the host's sign-in allows 10 attempts per IP address in 10 minutes.

Raised hands travel through the database, not through the room: the server decides who is on stage, so it has to know. With hundreds of hands up at once, you could tell each viewer with [messages](https://purpleume.com/docs/messages/) (`rooms.send_message` with `to`) instead of having their pages ask.

Compared with the Next.js example: the stage is in Django's database instead of memory or Upstash Redis, and the viewer id and the host flag are in Django's session instead of signed cookies of their own. The pages are plain JavaScript modules instead of React.

## Broadcast from OBS

The host can go live from OBS Studio over WHIP instead of the camera in the browser. On the host's page, click **Broadcast from OBS**: the server makes a token for the identity `studio` that may publish, valid for 4 hours, and the page shows it with the address. In OBS, open **Settings > Stream**, choose the service **WHIP**, and enter the address as **Server** and the token as **Bearer Token**. Stop the camera on the host's page first, or both will be on stage.

The token is the stream key: OBS uses the same one every time it connects, so it lasts the whole broadcast instead of 10 minutes. Treat it like a password. For the encoder settings, see the [obs-broadcast](../obs-broadcast/) example and [WHIP](https://purpleume.com/docs/whip/).

## Before you go live

This example shows the mechanics. Running a public broadcast where viewers come on camera is your responsibility:

- **Sign-in.** One shared passcode is a stand-in. Use Django's own users for the host, and decide in `is_host()` in [`stage/views.py`](stage/views.py) who may host.
- **Viewers.** Anyone with the address can watch, on your bill. If your broadcast is not for everyone, check who may watch in the `join` and `token` views.
- **Terms and consent.** A guest on stage is seen by every viewer. Write terms for your viewers, and tell guests before their camera comes on.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the host's and the guests' video keeps flowing to every viewer unchecked; with `closed`, the server holds it back until moderation resumes, and the stage goes dark. The page shows a notice meanwhile. Choose the fail mode before you invite guests on stage, or move to a paid plan.
- **Your rule for flagged video.** This example blurs or hides flagged video and leaves the rest to the host. Add a [webhook](https://purpleume.com/docs/webhooks/) for `moderation.flagged` if your service should send a guest back or remove the host by itself.
- **The database.** SQLite in `data/` is for trying the example. On Render and Railway that file is lost on every deploy. Use PostgreSQL (or a persistent disk) for a real broadcast.
- **One process.** The rate limits count in the memory of the one Gunicorn process that [`start.sh`](start.sh) starts. With more processes or machines, use Redis or the database as Django's cache.
- **Room size.** Every viewer is a participant. The number of people in a room [depends on your plan](https://purpleume.com/docs/concepts/).
- **Spending limit.** Set a spending limit in the dashboard, so that a crowd of viewers cannot run up your bill.
- **IP addresses.** On Render and Railway the example takes the visitor's address from `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`. Behind Render or Railway, the example trusts `X-Forwarded-Proto` and marks the cookies `Secure`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` (or the service's variables) and restart |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| "Waiting for the host to go live" | The host has not clicked **Go live with camera**, or OBS is not streaming |
| The raised hand does not appear on the host's page | The viewer's page must stay open. Two tabs of the same window are the same viewer |
| `that hand is no longer up` | The viewer lowered the hand or closed the page |
| `the stage is full` | Send a guest back first; the stage takes three |
| `The server answered 403.` | The CSRF check failed: reload the page. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `Bad Request (400)` on every page | The host name is not in `ALLOWED_HOSTS`: add it to `DJANGO_ALLOWED_HOSTS` |
| The **Watch** button stays grey, and the console says `Failed to find a valid digest in the 'integrity' attribute` | The CDN file and the hash in `base.html` do not match. Copy both from this repository again |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the viewer's view-only token and its identity in the session, raising and lowering hands, the host's passcode and its limit, the host's and OBS tokens, bringing on stage with a token that can publish and moderation on, a new identity for each turn, the size of the stage, a closed page dropping its hand, and sending back with a ban. The REST client is replaced, so no request goes to purpleUMe. The page scripts have no unit tests here.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [WHIP](https://purpleume.com/docs/whip/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
