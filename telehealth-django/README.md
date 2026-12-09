# Video visits with a lobby (Django)

A patient opens the link of their appointment, checks their camera, microphone and network, and checks in. They wait in the lobby until the clinician presses **Admit**; only then does the server give the patient a connection token, so nobody can enter a visit early. The two talk on camera with a short text chat, and **End visit** closes the room. Built with Django (accounts, groups, the admin), the [Python server SDK](https://pypi.org/project/purpleume/) in the views and [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the pages.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`clinic/models.py`](clinic/models.py) | `Appointment`: patient, clinician, time, status (`scheduled`, `waiting`, `admitted`, `finished`), its own room name and the patient's unguessable link key |
| [`clinic/views.py`](clinic/views.py) | The lobby, Admit and End visit for clinicians; check-in, status and the token for patients (refused until admitted); the webhook |
| [`clinic/calls.py`](clinic/calls.py) | Tokens (`AccessToken.mint`) and `rooms.close` with the Python SDK |
| [`clinic/admin.py`](clinic/admin.py) | Staff create appointments in the Django admin and copy the patient's link from the list |
| [`clinic/static/clinic/patient.js`](clinic/static/clinic/patient.js) | The patient's page: device check with `listRegions` and `measureRtt`, check-in, waiting, joining |
| [`clinic/static/clinic/call.js`](clinic/static/clinic/call.js), [`clinician.js`](clinic/static/clinic/clinician.js), [`lobby.js`](clinic/static/clinic/lobby.js) | The visit for both sides (video, chat, reconnecting), the clinician's Join, and the lobby list that refreshes every 3 seconds |
| [`clinic/templates/clinic/`](clinic/templates/clinic/) | The Django templates; `@purpleume/rtc` comes from a CDN through an import map, pinned to one version and its hash |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | Gunicorn in a container, and the settings for Render and Railway |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env             # then put the secret in it
   python manage.py migrate
   python manage.py createsuperuser
   ```

3. Start the server and open the admin at http://localhost:8000/admin/:

   ```sh
   python manage.py runserver
   ```

4. In the admin, open your user and add it to the group **Clinicians** (the migration creates it). Add an **Appointment** for today with yourself as the clinician, save it, and copy the patient's link from the list.
5. Open http://localhost:8000/ (the lobby) in a normal window. Open the patient's link in a private window, press **Check camera, microphone and network**, then **Check in**. The patient appears in the lobby within 3 seconds; press **Admit**, then **Join the visit**. Use headphones, or the two windows will feed back.
6. Press **End visit**: the patient's page says that the visit has ended, and the link no longer gets a token.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `telehealth-django/render.yaml`. Render asks for the API key secret, the webhook secret (leave it empty until you set up webhooks) and a first staff user (`DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD`), generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `TIME_ZONE` to your clinic's time zone, so that the lobby's "today" is yours.

### On Railway

Create a service from this repository with the root directory `telehealth-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `DJANGO_SECRET_KEY`, `DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD` and `TIME_ZONE` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## How it works

1. **Appointments.** Staff create an `Appointment` in the admin. It gets a room name of its own (`visit-<random>`) and a patient key of 32 random characters for the link `/visit/<key>/`. purpleUMe has nothing to create in advance: the room starts when the first of the two joins with a token for that name.
2. **Device check.** The patient's page opens the camera and microphone for a preview, and measures the round-trip time to purpleUMe's regions with `listRegions` and `measureRtt`, which need no token. **Check in** turns on only once the camera and microphone work.
3. **The lobby.** Check-in sets the appointment to `waiting`. The clinician's lobby, behind Django's login and the **Clinicians** group, fetches the server-rendered list every 3 seconds. The patient's page asks for the status every 3 seconds.
4. **Admit, then the token.** **Admit** is a form post that changes `waiting` to `admitted` in one `UPDATE`. The patient's token view answers 403 for every other status, so the token exists only after admitting. The room and the identity (`patient-<id>`, `clinician-<user id>`) come from the appointment, never from the browser. Clinicians get tokens only for their own appointments.
5. **The visit.** Both sides join with `Room.connect(token, { getToken, messages: true })`, publish the camera and the microphone, and show the other person's video from `trackSubscribed`. The chat goes over room messages on the topic `chat` (the token has the `message` grant). While the SDK reconnects, the page says so; its new token comes from the same view, so it works only while the visit is still admitted.
6. **End visit.** The server marks the appointment `finished` and calls `rooms.close`, which disconnects both sides at once. From then on the link gets no token and cannot check in again.
7. **Webhook.** With a webhook endpoint set up, `room.started` and `room.finished` record when the call really began and ended on the appointment, shown in the admin.

## Webhooks (optional)

The visits work without them.

1. Deploy the app, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume/` and the events `room.started` and `room.finished`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The view is `csrf_exempt` and verifies the signature over `request.body`, the bytes exactly as they arrived. Each event id is stored once, so a delivery that arrives twice changes nothing.

## Before you go live

This example shows the call flow. What your service must do for health information, consent and records where you operate is yours to decide and build.

- **Patients' identity.** Anyone with the link can check in as that patient. Send links only to the patient, over a channel you trust, or put the patient page behind your own sign-in.
- **Who admits whom.** Clinicians see and admit only their own appointments. Add a group or a permission if receptionists should admit for them.
- **The database.** SQLite in `data/` is for the example: on Render and Railway it is lost when the service is deployed again. Use PostgreSQL (`DATABASES` in [`config/settings.py`](config/settings.py)).
- **Late and missed visits.** Appointments stay in the lobby for the whole day of their time. Mark missed ones `finished` in the admin, or add your own rule.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** It stays in the server's environment; templates and static files never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` in the log | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Only clinicians can open this page.` | Add the user to the group **Clinicians** in the admin |
| The lobby says there are no visits today | The appointment's time is on another day in `TIME_ZONE`, or it belongs to another clinician |
| The patient stays at "Please wait" | The clinician has not pressed **Admit** yet |
| `Could not join: not admitted` | The visit was ended, or not admitted yet |
| `This visit has ended.` right after opening the link | The appointment is `finished`. Change its status in the admin to try again |
| `Camera and microphone: NotAllowedError` | Allow the camera and microphone for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests of the views (no patient token before Admit or after End visit, the patient key, the Clinicians group, another clinician's appointments, CSRF, the tokens' rooms, identities and grants, End visit closing the room) and of the webhook (signature, changed body, repeated event ids, the recorded times), with a test database and a stand-in for purpleUMe's REST API. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
