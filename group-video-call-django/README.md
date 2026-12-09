# Group video meeting in Django

The [group-video-call](../group-video-call/) example written as a Django project. Someone creates a meeting link with the host passcode, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. Meetings are rows in Django's database; the views mint tokens with the [`purpleume`](https://pypi.org/project/purpleume/) package, and the page joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) from a CDN.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`meetings/views.py`](meetings/views.py) | The passcode form that creates a meeting, the meeting page, `POST /m/<code>/join` (the name; the server makes the identity and keeps it in the session) and `POST /m/<code>/token` |
| [`meetings/models.py`](meetings/models.py) | `Meeting`: a random code, and the room name made from it |
| [`meetings/web.py`](meetings/web.py), [`meetings/purpleume.py`](meetings/purpleume.py) | Request bodies, the passcode check, rate limits in Django's cache, and the token signer |
| [`meetings/templates/meetings/meeting.html`](meetings/templates/meetings/meeting.html) | The page: the lobby and the call, the import map that pins the browser SDK and its hash |
| [`meetings/static/meetings/meeting.js`](meetings/static/meetings/meeting.js) | The lobby preview and device lists, the grid with pages, the presenter layout, mute, camera, screen share, device menus and leave |
| [`meetings/static/meetings/speaker.js`](meetings/static/meetings/speaker.js), [`layout.js`](meetings/static/meetings/layout.js) | The active speaker (Web Audio levels, smoothed, with a short delay before the highlight moves), and the grid's columns and pages |
| [`meetings/tests/test_meetings.py`](meetings/tests/test_meetings.py) | Tests of the passcode, the links, the session and the token |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise for the page scripts), its start script, and the Render and Railway settings |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-django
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

4. Open http://localhost:8000, type the passcode and press **New meeting**. Type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `group-video-call-django/render.yaml`. Render asks for the API key secret and the host passcode, generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service's host name is allowed automatically.

### On Railway

Create a service from this repository with the root directory `group-video-call-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `DJANGO_SECRET_KEY` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## How it works

1. **Meeting links.** The home page is a Django form. With the right passcode, the view saves a `Meeting` with ten random characters as its code and redirects to `/m/<code>/`. The room is `meet-<code>`, made by the server. A made-up link finds no row: a 404 on the page, the join view and the token view. Ten tries per address in ten minutes, counted in Django's cache, keep the passcode from being guessed.
2. **Who joins.** Anyone with the link enters a name. `POST /m/<code>/join` makes a random identity and keeps it with the meeting code and the name in `request.session`, behind Django's HTTP-only session cookie. The browser never picks a room or an identity.
3. **The token.** `POST /m/<code>/token` checks the meeting and that the session is for this meeting, then signs a token locally with `AccessToken(...).mint(room=meeting.room, identity=..., name=..., ttl=600, grants=Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=False))`. The page passes the same request as `getToken` to `Room.connect`, so a reconnect gets a fresh token.
4. **CSRF stays on.** The meeting page sets the `csrftoken` cookie (`ensure_csrf_cookie`), and the script sends it in the `X-CSRFToken` header with each `fetch`.
5. **The lobby.** Before joining, the page previews the camera with `getUserMedia` and lists the devices. The chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })` once the room is connected. In the call, the device menus follow `devicesChanged`, and choosing another device unpublishes the track and publishes it again from the new one.
6. **The grid.** You first, then everyone else. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages. Remote microphones play in hidden `<audio>` elements whatever page is shown.
7. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second the page reads the levels, and [`speaker.js`](meetings/static/meetings/speaker.js) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
8. **Screen share.** **Share screen** calls `publishScreen()` from the click, which opens the browser's picker. While a screen track is in the room, everyone gets the presenter layout. The button is disabled for others while someone shares; when the presenter stops from the browser's own bar, the SDK unpublishes the track and the grid comes back.
9. **Connection.** Each tile has a dot from `connectionQuality`. While the SDK restores a lost connection the page shows a banner, and `limit_exceeded` (the room is full for your plan) becomes a sentence instead of a code.

## Before you go live

- **Your sign-in.** Replace the host passcode with Django's own users: `login_required` on the view that creates meetings, and on the meeting page as well if joining should need an account. Keep the rule that the server makes the room and the identity.
- **The database.** SQLite in `data/` is for trying the example. On Render and Railway that file is lost on every deploy, meetings included. Use PostgreSQL (or a persistent disk) before you send real links.
- **Meeting links last.** A meeting link works until you delete the meeting in the admin (`/admin/`, after `python manage.py createsuperuser`). If links should expire, add a field for it and check it in the token view.
- **One process.** The rate limits count in the memory of the one Gunicorn process that [`start.sh`](start.sh) starts. With more processes or machines, use Redis or the database as Django's cache.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound. To play a video with sound, play it on your microphone or send a link.
- **Spending limit.** Set a spending limit in the dashboard.
- **DJANGO_SECRET_KEY.** When it is empty, the example derives one from the API key secret. Set your own; Render's Blueprint generates one.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`. Behind Render or Railway, the example trusts `X-Forwarded-Proto` and marks the cookies `Secure`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` (or the service's variables) and restart |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| The meeting page is a 404 | The link is incomplete, or the meeting was deleted (or lost with the SQLite file on a deploy) |
| `enter your name for this meeting` | The browser joined another meeting since; reload the page and join again |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `token: HTTP 403` or `join: HTTP 403` | The CSRF check failed: reload the page. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `Bad Request (400)` on every page | The host name is not in `ALLOWED_HOSTS`: add it to `DJANGO_ALLOWED_HOSTS` |
| Nothing happens on Join, and the console says `Failed to find a valid digest in the 'integrity' attribute` | The CDN file and the hash in `meeting.html` do not match. Copy both from this repository again |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the host passcode and its limit, made-up links, the name, the token's room, identity, lifetime and grants, the same identity after a reload, no token without the session or with the session of another meeting, and the CSRF check. No request goes to purpleUMe. The page scripts have no unit tests here; the [group-video-call](../group-video-call/) example tests the same grid and active speaker rules.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
