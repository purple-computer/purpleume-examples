# Random video chat with moderation (Django)

The [random-chat](../random-chat/) example written as a Django project. Strangers are paired one to one for a video call, with text chat, a Next button and a Report button. purpleUMe checks every video and blurs or hides what it flags; this app removes whoever is flagged or reported and keeps them out of matching for a day. The queue, the bans and the reports are Django models, staff read reports in the Django admin, and the page loads [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) from a CDN, so there is no JavaScript build.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`chat/views.py`](chat/views.py) | The rules form, and the JSON views the page calls: match, token, leave, report, and the webhook |
| [`chat/matchmaker.py`](chat/matchmaker.py) | The queue with the Django ORM: pairing inside one locked transaction, Next, bans |
| [`chat/models.py`](chat/models.py), [`chat/admin.py`](chat/admin.py) | Tickets, calls, bans and reports, and the admin pages for reports and bans |
| [`chat/calls.py`](chat/calls.py) | Tokens and removals with the [Python SDK](https://pypi.org/project/purpleume/) |
| [`chat/visitors.py`](chat/visitors.py), [`chat/ratelimit.py`](chat/ratelimit.py) | The visitor's random id in the session, their IP address, and the request limits |
| [`chat/templates/chat/`](chat/templates/chat/), [`chat/static/chat/chat.js`](chat/static/chat/chat.js) | The rules page and the chat page: searching, the call, Next, Report and the text chat |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | Gunicorn in a container, and the settings for Render and Railway |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-django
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

4. Open http://localhost:8000 in a normal window and in a private window, accept the rules in both, and press Start. The two are paired. Open a third window (another browser, or another private window profile) to see Next pair you with someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the session cookie, so they are the same person.

To read reports and bans, run `python manage.py createsuperuser` and open http://localhost:8000/admin/.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `random-chat-django/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, `PURPLEUME_WEBHOOK_SECRET` (leave it empty until you set up webhooks) and a staff user for the admin, generates `DJANGO_SECRET_KEY`, sets `TRUST_PROXY=1`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service's host name is allowed automatically.

### On Railway

Create a service from this repository with the root directory `random-chat-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `DJANGO_SECRET_KEY` and `TRUST_PROXY=1` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## How it works

1. **Rules and identity.** The first page is a form. Accepting the rules stores a random id (`v-` and 32 hex digits) in the visitor's Django session. That id is the participant identity in purpleUMe; the other person sees it, but what proves who you are is the session cookie, which only your browser holds. The browser never sends a room or an identity.
2. **Matching.** The page posts to `/api/match/` once a second. The first person waits; the next one is paired with them, and the server makes a new room name for the two of them (`random-<uuid>`). Both get a token for that room and nothing else, minted with `AccessToken.mint` with the `message` grant and `moderation=True`. `matchmaker.match` changes the queue only inside `transaction.atomic()` after `select_for_update()` on one lock row, so two people arriving at the same moment never end up in a room of three. A waiting visitor who stops asking for 15 seconds (closed the tab) leaves the queue.
3. **Next.** The page leaves the room, posts to `/api/leave/`, and searches again. When the other person leaves, the page searches again by itself. Two people who just talked are not paired again for five minutes.
4. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
5. **Report.** The server already knows who the visitor is talking to, so the browser sends nothing. `calls.remove_and_ban` saves a `Ban` for that person (by id, and by IP address when it is known) for a day, then removes them from the room with `client.participants.remove(room, identity, ban=True)`. The report itself is saved as a `Report` row for the admin.
6. **Webhook.** With a webhook endpoint set up, a `moderation.flagged` event removes and bans the flagged person in the same way, without waiting for a report. `moderation.paused` and `moderation.resumed` go to the log.
7. **CSRF and limits.** Django's CSRF protection stays on: the page sends the `csrftoken` cookie's value in `X-CSRFToken`, and the `pagehide` beacon sends it as a form field. `@rate_limit` counts requests per visitor and per IP address in Django's cache, so one client cannot drain the queue or your allowance.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the app, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume/` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The view is `csrf_exempt`, and it verifies the signature over `request.body`, the bytes exactly as they arrived, with `verify_webhook_request`.

## Before you go live

This example shows the mechanics. Running a service where strangers meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The button on the first page is a placeholder.
- **Reports.** Review the reports in the admin and answer appeals. Deleting a `Ban` lets that visitor or address be matched again.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and nobody is removed by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes. The page shows a notice meanwhile. For strangers on camera, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example removes anyone who is flagged. Change `purpleume_webhook` in [`chat/views.py`](chat/views.py) if your service needs a different rule, for example only for the `block` action.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of visitors cannot run up your bill.
- **The database.** SQLite in `data/` is for one server, and on Render and Railway it starts empty on every deploy, bans included. Point `DATABASES` at PostgreSQL for anything real: `select_for_update()` then locks the queue row across every server. Move the cache in `CACHES` to Redis or the database too, so that the request limits are shared.
- **IP addresses.** `TRUST_PROXY=1` takes the first address of `X-Forwarded-For`. Set it only behind a proxy that writes that header itself, as Render's and Railway's do.
- **The secret.** It stays in the server's environment. Templates and `chat.js` never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` in the log, and HTTP 500 | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `no such table: chat_ticket` | Run `python manage.py migrate` |
| `accept the rules first` | The session has no visitor id: reload the page and accept the rules again |
| Always "Looking for someone" | Nobody else is searching. Open a second window that does not share the cookie |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `You cannot be matched right now` | You were reported or flagged. The ban lasts a day; delete it in the admin, or delete `data/db.sqlite3` on your computer |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this site reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
python -m pytest
```

runs the tests of the queue (pairing, Next, leaving, the stale queue, bans), the views (the rules first, tokens only for your own match, CSRF, the rate limit, Report) and the webhook (signatures, a changed body, repeats), with a test database and a stand-in for purpleUMe's REST API. They need no purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
