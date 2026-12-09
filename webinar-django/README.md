# Webinar with Q&A (Django)

The [webinar](../webinar/) example written as a Django application. A few presenters share their cameras and slides while the audience watches and listens. Attendees send questions to the presenters only; a presenter approves one, and it appears on everyone's screen, where attendees can upvote it. Presenters sign in with Django users; the views mint tokens with the [Python SDK](https://pypi.org/project/purpleume/) and send approved questions into the room from the server, and the page uses [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) from a CDN, without a build step.

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour webinars a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every attendee is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`webinar/calls.py`](webinar/calls.py) | A token for the webinar room by role: presenters publish camera, microphone and screen; attendees `publish: False` with the `message` grant |
| [`webinar/roles.py`](webinar/roles.py) | Who is who: a signed-in user who is staff or in the Presenters group presents; anyone else joins with a name kept in the session |
| [`webinar/views.py`](webinar/views.py) | The join form, the token, approving (`/api/stage/`, sent with `client.rooms.send_message` on the topic `stage`), one upvote per identity (`/api/vote/`, topic `votes`), the attendance page and the webhook |
| [`webinar/models.py`](webinar/models.py) | `StageQuestion`, `Vote` (unique per question and identity), `WebhookEvent` (unique event id) and `AttendanceEntry` |
| [`webinar/attendance.py`](webinar/attendance.py) | Adds up each attendee's visits from `participant.joined` and `participant.left` |
| [`webinar/templates/webinar/webinar.html`](webinar/templates/webinar/webinar.html), [`webinar/static/webinar/webinar.js`](webinar/static/webinar/webinar.js) | The page: `Room.connect(token, { getToken, messages: true })`, Share slides (`publishScreen`), the question box and the presenters' queue |
| [`webinar/admin.py`](webinar/admin.py) | The stage and the attendance in the Django admin |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, migrations, the first presenter) and the settings for Render and Railway |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file, the database and a presenter:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webinar-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env             # then put the secret in it
   python manage.py migrate
   python manage.py createsuperuser # this user presents
   ```

3. Start the server:

   ```sh
   python manage.py runserver
   ```

4. Open http://localhost:8000, click **Sign in as a presenter** and sign in with that user: your camera goes live. Press **Share slides** and pick a tab or window.
5. In a private window (or another browser), join with a name. You see the presenter and the slides. Type a question and press **Ask**: it shows under **Waiting for approval** on the presenter's page only. Press **Approve** there, and the question appears for everyone, with an **Upvote** button for attendees.

Use headphones or mute the speakers, or the windows will feed back. More presenters: in the admin (http://localhost:8000/admin/), give a user staff status, or add them to the **Presenters** group.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webinar-django/render.yaml`. Render asks for the API key secret, the webhook secret and the first presenter (`DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD`), generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `webinar-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `DJANGO_SECRET_KEY`, `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` in the service's variables and give it a public domain.

## How it works

1. **Roles in the token.** `/api/token/` reads who the visitor is from Django's session, never from the request body, and mints a token for the room `WEBINAR_ROOM`. A signed-in user with staff status or in the Presenters group gets `sources: ["camera", "microphone", "screen"]`; an attendee gets `publish: False`, so the room only carries the presenters' tracks. Both get the `message` grant. The identity starts with the role (`presenter-<user id>`, `attendee-<random id>`), so every page can tell who presents.
2. **Questions go to the presenters only.** The question box calls `room.sendMessage(question, { topic: 'question', to: [presenter identities] })`. Other attendees never receive unapproved questions. The presenter's page trusts `from.identity`, which purpleUMe fills in, and shows the asker's name from the token. Just after messages open, a send can fail with `not_connected`; the page tries once more.
3. **Approve.** A presenter's **Approve** posts the question to `/api/stage/`, which checks that the user presents, saves a `StageQuestion` and then sends it to the room with `client.rooms.send_message(room, payload, topic="stage")`. Every page, the presenters' included, adds it to the list; other presenters drop it from their queue. **Dismiss** only removes it from that presenter's queue.
4. **Server messages only.** A message sent through the REST API arrives without `from`. Pages accept `stage` and `votes` only without `from`, so an attendee cannot put a question on stage by sending one of those topics.
5. **Upvotes.** `/api/vote/` saves a `Vote`, whose unique constraint on question and identity counts each person once, and sends the new count on the topic `votes`. A page that joins late reads the stage and the counts from `GET /api/stage/`.
6. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for the webinar room are verified on `request.body`, de-duplicated on the event id (`WebhookEvent`) and saved. Presenters open **Attendance** to see who came and for how long; staff see the same rows in the admin.
7. **Simulcast.** Presenters' cameras are sent in several layers, and each attendee receives the one their connection can take, without any code here.

## Webhooks

The attendance report is optional; the webinar works without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume/` and the events `participant.joined` and `participant.left`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The view is `csrf_exempt`, because purpleUMe sends no CSRF token, and it checks the signature over `request.body`, the bytes exactly as they arrived.

## Before you go live

- **Room size.** Every attendee is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Choose the plan for the audience you expect; the next person is refused with `limit_exceeded`.
- **Registration.** Here anyone with the address can attend. For registered attendees, check your registration list in `views.join` (or require a Django sign-in for attendees too) before the session is set; the token view only trusts the session.
- **Presenters.** Presenters are Django users, so they each have their own password; add Django's password reset or your single sign-on if they need it. Remove staff status or the group to take someone off stage at their next token.
- **Questions are not stored until approved.** A question waiting for approval lives in the presenters' pages. Save questions in a model if you need a record, or if presenters may reload.
- **The database.** SQLite in `data/` is for trying it out. On Render and Railway the disk is replaced at every deploy, so the stage, the votes and the attendance start empty again; set `DATABASES` to PostgreSQL in [`config/settings.py`](config/settings.py) for a real event.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** It stays in the server's environment. Templates and static files never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` in the log, `Could not join` on the page | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Wrong user name or password.` | Create the presenter with `python manage.py createsuperuser`, or set `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` on the service |
| Signed in, but joining as an attendee | The user needs staff status or the Presenters group (in /admin/) |
| `No presenter is in the room yet.` | Questions go to presenters only; wait for one to join |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| `CSRF verification failed` | Open the site at the address in `DJANGO_ALLOWED_HOSTS`; behind your own proxy, add its `https://` origin to `CSRF_TRUSTED_ORIGINS` |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests of the token view (grants by role, staff and the Presenters group, no session, the CSRF check), of approving and voting with a stand-in for the REST client (presenters only, sent once, one vote per identity, a room that is not open), and of the webhook and the attendance page (signature, a changed body, duplicates, visits added up). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
