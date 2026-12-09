# Video calls for a Django dating site

Members who matched can call each other on video. This is the [`dating-call`](../dating-call/) example written as a Django project: models for matches, calls, blocks and reports, function views that decide who may call whom, a token view that signs connection tokens with the [`purpleume`](https://pypi.org/project/purpleume/) package, templates with the browser SDK from a CDN, and the Django admin for staff. The incoming-call screen has Accept and Decline; the call has your own preview, Mute, Camera, Hang up and Report. purpleUMe checks every video and blurs or hides what it flags, and the call screen says so.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`calls/models.py`](calls/models.py) | `Match`, `Call` (its id is the room name), `Block`, `Report`, and `ProcessedEvent` for webhook ids |
| [`calls/phone.py`](calls/phone.py) | The life of a call in transactions: start (busy, blocked), ringing, answered, missed, lost, ended |
| [`calls/views.py`](calls/views.py) | The pages, the call API, the token view, the report view and the webhook view |
| [`calls/purpleume.py`](calls/purpleume.py) | `AccessToken` and `Client` set up from settings: the token's grants, removal with ban, closing a room |
| [`calls/limits.py`](calls/limits.py) | Request limits per user and per IP address, counted in Django's cache |
| [`calls/static/calls/phone.js`](calls/static/calls/phone.js) | The page: asks about calls once a second, rings, joins with `@purpleume/rtc` |
| [`calls/templates/calls/`](calls/templates/calls/) | The sign-in page (a stand-in) and the phone page with the import map of the SDK |
| [`calls/migrations/0002_demo_users.py`](calls/migrations/0002_demo_users.py) | Two made-up members, Alex and Sam, matched with each other |
| [`calls/admin.py`](calls/admin.py) | Calls, reports, blocks and matches in the Django admin |
| [`tests/test_calls.py`](tests/test_calls.py) | The call flow, the token's claims, reports and the webhook |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise), its start script, and the Render and Railway settings |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env             # then put the secret in it
   python manage.py migrate
   ```

3. Start the server:

   ```sh
   python manage.py runserver
   ```

4. Open http://localhost:8000 in a normal window and sign in as Alex. Open it again in a private window and sign in as Sam. As Alex, press **Video call** next to Sam; Sam's window rings. Accept, and you are in a call.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the session, so they are the same person. For the admin, run `python manage.py createsuperuser` and open http://localhost:8000/admin/.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `dating-call-django/render.yaml`. Render asks for the API key secret, the optional webhook secret and a first staff user (`DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD`), generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The deployed demo keeps the made-up sign-in, so anyone with the address can be Alex or Sam.

### On Railway

Create a service from this repository with the root directory `dating-call-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `DJANGO_SECRET_KEY`, `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` in the service's variables and give it a public domain.

## How it works

1. **Calling.** Alex presses Video call. `POST /api/calls/` checks that the two have a `Match`, that neither is in a call that is not over and that neither has blocked the other, then creates a `Call` whose id (`call-` and a UUID) is the room name. [`calls/phone.py`](calls/phone.py) runs this in one transaction, and `settings.py` makes SQLite take the write lock when a transaction starts, so two people calling each other at the same moment get one call.
2. **Ringing.** Both pages ask `GET /api/call/` once a second. Sam's page learns that a call rings and shows Accept and Decline. Nobody answering for 30 seconds makes it a missed call. The same requests tell the server that both people are still there: a call where one of them stops asking for 20 seconds (the page was closed) ends as lost.
3. **Answering.** Only Sam can answer a call to Sam. Then both pages ask `POST /api/calls/<id>/token/`. The view mints a token only for the two people of an answered call, for that call's room, with the identity `user-<pk>` and the member's name, grants written out (camera and microphone, no messages), `moderation: True` and 10 minutes to join. The browser never picks a room or an identity. `getToken` posts to the same view when the SDK reconnects.
4. **Moderation.** The token turns moderation on for both. When purpleUMe flags a video, the SDK blurs it or shows black, for the other person and in your own preview, and the page puts "Video hidden by moderation" over it from the `moderation` event. While your account's moderation is paused, the page says that video is not being checked.
5. **Hanging up.** Hang up leaves the room and tells the server; closing the page does the same with a `keepalive` request. The other page sees the person leave the room, and the server's answer says why the call ended.
6. **Report.** The page sends only the call's id. The view takes the other person from the stored call, blocks the two from calling each other for 30 days, stores a `Report` for staff, and removes that person from the room with `Client(...).participants.remove(room, identity, ban=True)`. The reported person's page shows that they were removed.
7. **Webhook.** With a webhook endpoint set up, a `moderation.flagged` event removes the flagged person with `ban=True` and closes the room, which ends the call for both. The view is `csrf_exempt`, verifies the signature on `request.body` with `verify_webhook_request`, and stores the event id in the same transaction as the work, so a repeated delivery is handled once and a failure is handled again on retry. `moderation.paused` and `moderation.resumed` go to the log.
8. **CSRF and limits.** CSRF protection stays on: the page sends the `csrftoken` cookie's value in `X-CSRFToken`. Every API view counts requests per user and per IP address.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume/` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the service's variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

This example shows the mechanics. Letting people meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your members' age as the law where you operate requires. The demo has no age check at all.
- **Your sign-in.** The demo's sign-in lets anyone be anyone. Replace `sign_in` and [`0002_demo_users.py`](calls/migrations/0002_demo_users.py) with your own users and `LoginView` (or your SSO) before real people use the site.
- **Your matches.** Replace the `Match` model with your own matching; `Match.exists_between` is the one question the views ask.
- **Reports.** Review them in the admin (mark them reviewed) and answer appeals. The block lasts 30 days; your site may unmatch the two for good.
- **The database.** SQLite in `data/` is for trying the example; on Render and Railway that file is lost on every deploy. Use PostgreSQL, and add `select_for_update()` to the queries in [`calls/phone.py`](calls/phone.py) that read a call.
- **Ringing.** Your site may already reach a member's phone or browser with push notifications or a WebSocket (Django Channels). Use that instead of asking once a second, and keep the views as the only place where a call's state changes.
- **Rate limits.** Django's local-memory cache counts per process. With several servers, configure Redis or Memcached as the cache.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and no call is ended by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and calls go on with sound only. For people who do not know each other, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example ends the call on any flag. Change `handle_event` in [`calls/views.py`](calls/views.py) if your service needs a different rule, for example only for the `block` action.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of calls cannot run up your bill.
- **DJANGO_SECRET_KEY.** When it is empty, the example derives one from the API key secret. Set your own; Render's Blueprint generates one.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` (or the service's variables) and restart |
| The other window does not ring | Both windows must be signed in as different members, and must not share the session: use a private window |
| `... is in another call, or you are.` | One of the two has a call that is not over. It ends 20 seconds after its page was closed |
| `You cannot call ...` | One of the two reported the other. Delete the `Block` in the admin |
| `token: HTTP 403` | The CSRF check failed: reload the page so it sets the `csrftoken` cookie. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `this app reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a test database and the purpleUMe REST API replaced by a fake: the pages, sign-in required, CSRF, ringing and who may answer, calling only matches, busy, the token only for the two people of an answered call and its claims, cancel, decline and hang up, missed and lost calls, a report removing the other person with `ban=True` and blocking them, the request limit, and the webhook (a bad signature, a flag ending the call once, a failure handled again on retry, an unknown type).

More: [documentation](https://purpleume.com/docs/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
