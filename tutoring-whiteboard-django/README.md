# Tutoring with a shared whiteboard (Django)

The [tutoring-whiteboard](../tutoring-whiteboard/) example written as a Django application. A tutor signs in, opens a lesson and sends the student a link. They see each other beside a whiteboard, and whatever one draws appears on the other's screen: pen, highlighter, eraser, five colours, pages, and a live pointer. Every finished stroke is one room message, so the board needs no realtime server of its own. Django views decide who gets a token; the page uses [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) from a CDN, without a build step.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`lessons/views.py`](lessons/views.py) | Open a lesson, the tutor's page, the student's page, and the token view: the role from the signed-in tutor or the student link, the identity kept in the session, the `message` grant |
| [`lessons/links.py`](lessons/links.py) | The student link: the room, signed with `django.core.signing` and valid for three hours |
| [`lessons/models.py`](lessons/models.py), [`lessons/admin.py`](lessons/admin.py) | `Lesson` (room name, tutor, expiry) and its admin |
| [`lessons/static/lessons/whiteboard.js`](lessons/static/lessons/whiteboard.js) | The board: drawing on a canvas, sending each stroke when the pen is lifted, receiving the other side's strokes, the catch-up for a newcomer, the pointer, pages, Download PNG |
| [`lessons/static/lessons/board.js`](lessons/static/lessons/board.js) | The board as data: strokes with ids, cutting and packing them into messages under 4,096 bytes, checking what arrives, drawing a page |
| [`lessons/static/lessons/lesson.js`](lessons/static/lessons/lesson.js), [`lessons/templates/lessons/lesson.html`](lessons/templates/lessons/lesson.html) | Joining with `Room.connect(token, { getToken, messages: true })`, the two videos, Mute, Leave, and the board read-only while reconnecting |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | Gunicorn in a container, and the settings for Render and Railway |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file, the database and a tutor:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/tutoring-whiteboard-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env             # then put the secret in it
   python manage.py migrate
   python manage.py createsuperuser # the first tutor
   ```

3. Start the server:

   ```sh
   python manage.py runserver
   ```

4. Open http://localhost:8000, sign in as the tutor and click **Open a lesson**. Click **Join the lesson as the tutor**, and open the student link in a private window to join as the student. Use headphones or mute the speakers, or the two windows will feed back.
5. Draw in one window: the stroke appears in the other when you lift the pen. Move the mouse over the board to show your pointer, and click **New page**.

Tutors are Django users: add more under **Users** at http://localhost:8000/admin/. The original example's `TUTOR_PASSCODE` is replaced by this sign-in.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `tutoring-whiteboard-django/render.yaml`. Render asks for the API key secret and the first tutor (`DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD`), generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service's host name is allowed automatically.

### On Railway

Create a service from this repository with the root directory `tutoring-whiteboard-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `DJANGO_SECRET_KEY`, `TRUST_PROXY=1`, `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## How it works

1. **Lessons and roles.** **Open a lesson** creates a `Lesson` with a new room name (`lesson-<12 hex digits>`) for the signed-in tutor; the room starts when the first of the two joins. The tutor's page shows the student link, `/join/<signed>/`, where `<signed>` is the room signed by `django.core.signing` with a key derived from `SECRET_KEY`. It stops working after three hours, or when the lesson's expiry passes.
2. **Tokens.** Both pages post to `/api/lessons/<room>/token/` with Django's CSRF token. The view gives the `tutor` role only to the signed-in user who opened the lesson, and the `student` role only to a request carrying a valid link for that very room; the page never names its role. The token is for that room, with `camera`, `microphone` and the `message` grant, and the role in its metadata. The identity starts with the role (`tutor-…`, `student-…`) and is kept in the session, so when the SDK asks for a new token while reconnecting (`getToken`), or the student reloads the page, the same person comes back.
3. **Strokes, not mouse moves.** While the pen is down, points are collected and drawn locally, skipping points closer than 3 units. When it is lifted, the stroke becomes one object, `{ id, page, tool, color, points }`, and goes out on the `board` topic. Points are whole numbers on a 1600 x 1000 board, so both screens draw the same picture at any size.
4. **Size.** A room message carries at most 4,096 bytes. `pack` puts as many strokes as fit under 3,800 bytes into one message, and `splitStroke` cuts a long stroke into pieces of 300 points that share their end points, so the line has no gaps.
5. **Receiving.** `decode` checks every field of what arrives (tools, the five colours, whole numbers on the board), because it comes from another browser. Strokes already on the board are skipped by id, so a stroke that arrives twice changes nothing.
6. **Catch-up.** Messages reach the people who are in the room at that moment. When messages open (the `messagesState` event), a newcomer sends `{"t":"hello"}` and the other side answers with the whole board and the current page, with `to` set to the newcomer and 80 ms between messages to stay within the room's rate. After a reconnect the question goes out again, and only the strokes that were missed are added. A student who reloads gets the board back this way while the tutor is in the lesson. A send that meets `not_connected` just after messages open is tried once more.
7. **The pointer.** Mouse positions go on the `pointer` topic at most ten times a second. Only the newest one is shown, and nothing stores them.
8. **Reconnecting.** While the room's state is `reconnecting`, the board is read-only and says so, so no stroke is drawn that the other side would not get.
9. **Pages, clear, download.** Page turns and clearing a page are messages too, so both sides follow. **Download PNG** saves the current page from the canvas.

## Before you go live

- **Who may join.** Any tutor can open lessons, and anyone with the student link can join until it expires. Take the room name from your booking, check in `home` that the signed-in user is the booking's tutor, and in `token` that the student is its student (for example a student account in place of the link).
- **Keeping the board.** The board lives in the two browsers. If the tutor and the student both leave, it is gone; to let the student review it later, post the strokes to a Django view from `whiteboard.js` (every minute and when leaving) and load them before the catch-up.
- **Expiry.** Lessons and links last three hours; people already in the lesson stay connected. Change `LESSON_TTL` in [`lessons/models.py`](lessons/models.py) for longer lessons.
- **Room size.** One-to-one is a choice of this app, not a limit of the room: anyone with the student link can join. Your plan limits the people in one room (Free 10, Pro 25, Business 100).
- **The request limit.** The token view counts requests per IP address in Django's cache, which is the memory of each process here. Use Redis or the database cache when you run several, and set a spending limit in the dashboard.
- **IP addresses.** The socket's address is used, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's and Railway's do.
- **The database.** SQLite in `data/` is lost when a container is replaced. Use PostgreSQL for the tutors and lessons of a real service.
- **The secret.** It stays in the server's environment. Templates and static files never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `This link is not a lesson of this server, or it has expired` | Open a new lesson; links last three hours, and stop working when `DJANGO_SECRET_KEY` changes |
| `link: not a lesson of this server, or expired` | The same, while joining |
| The Join button stays grey | The SDK did not load from the CDN; check the browser's network tab and any Content Security Policy |
| Strokes do not arrive | Check that `Room.connect` has `messages: true` and that the token has the `message` grant |
| `not sent: rate_limited` in the console | Too many messages at once; the catch-up waits 80 ms between messages, keep it that way |
| The board is grey and says read-only | The connection is being restored; it comes back by itself |
| `CSRF verification failed` | Open the page from the same address you browse with (`localhost` or `127.0.0.1`), or add your domain to `DJANGO_ALLOWED_HOSTS` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
python -m pytest
node --test "test/*.test.mjs"
```

`pytest` runs the tests of the views (opening a lesson, the tutor's and the student's tokens, signed and expired links, one room per link, the identity kept across reconnects, names, CSRF, the request limit, the grants). `node --test` runs the tests of the board (strokes added once, clearing, pages, cutting long strokes, packing under the size limit, rejecting malformed messages, pointer positions) with Node.js 22 or later. `python -m pytest` also runs the board's tests through Node when `node` is on the PATH, so CI checks both. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
