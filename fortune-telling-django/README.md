# Pay-per-minute video readings with Django

A client picks a reader, starts a private video reading, and pays from a prepaid balance only for the minutes they were in the call together. This is the [`fortune-telling`](../fortune-telling/) use case written as a Django project: models for readers, balances, readings and a ledger, function views that decide who may join, a token view that signs connection tokens with the [`purpleume`](https://pypi.org/project/purpleume/) package, templates with the browser SDK from a CDN, and the Django admin for top-ups. The minutes come from purpleUMe's `participant.joined` and `participant.left` webhooks, not from the page. purpleUMe checks both videos and blurs or hides what it flags, and the page says so.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`readings/models.py`](readings/models.py) | `Reader` (rate, availability), `Wallet`, `Reading` (its room is `reading-<id>`), `Presence` (one row per connection), `LedgerEntry`, `ProcessedEvent` |
| [`readings/billing.py`](readings/billing.py) | The rules, without the database: time together, the minutes, when a reading ends |
| [`readings/service.py`](readings/service.py) | Starting a reading, recording webhook events once, ending, charging the balance, the sweep, the catch-up from `GET /v1/events` |
| [`readings/views.py`](readings/views.py) | The pages, the reading API, the token view and the webhook view |
| [`readings/purpleume.py`](readings/purpleume.py) | `AccessToken` and `Client` set up from settings: the token's grants, removing a participant, closing a room |
| [`readings/management/commands/`](readings/management/commands/) | `sweep` (ends and charges readings, `--every 30` repeats it) and `catch_up` (missed events) |
| [`readings/static/readings/reading.js`](readings/static/readings/reading.js) | The reading page for both sides: status, time left, the call with `@purpleume/rtc` |
| [`readings/templates/readings/`](readings/templates/readings/) | Sign-in (a stand-in), the reader directory, the reader's page, the reading page |
| [`readings/migrations/0002_demo_users.py`](readings/migrations/0002_demo_users.py) | Made-up users: Mika (a client with 10.00) and two readers, Luna and Orion |
| [`tests/`](tests/) | The billing rules, and the flow with a test database and a fake REST API |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise, the sweep), its start script, and the Render and Railway settings |

## Run it

You need Python 3.12 or later and a purpleUMe account. For the minutes to count while you watch, purpleUMe's webhook must reach your computer, which needs a tunnel such as [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/). Without one, `python manage.py catch_up` fetches the same events afterwards.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fortune-telling-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env             # then put the secret in it
   python manage.py migrate
   ```

3. Start a tunnel to port 8000, for example `cloudflared tunnel --url http://localhost:8000`. In the dashboard, add a webhook endpoint with the address `https://<tunnel host>/webhooks/purpleume/` and the events `participant.joined` and `participant.left`. Put its signing secret (`whsec_...`) in `.env` as `PURPLEUME_WEBHOOK_SECRET`, and add the tunnel host to `DJANGO_ALLOWED_HOSTS`.
4. Start the server:

   ```sh
   python manage.py runserver
   ```

5. Open http://localhost:8000, sign in as Luna and tick **Available for new readings**. Keep the page open.
6. In a private window, sign in as Mika and press **Start a reading** next to Luna. Press **Join**. In Luna's window, press **Open** next to Mika, then **Join**. Time together counts on both pages.
7. Press **End the reading** on either side. A few seconds later the page shows the minutes charged and Mika's new balance.

Use headphones or mute the speakers, or the windows will feed back. Without the tunnel, the page says "Counting the minutes..." after the end; run `python manage.py catch_up` within a minute and the reading is charged from the events purpleUMe kept. Top up Mika's balance in the admin (`python manage.py createsuperuser`, then http://localhost:8000/admin/, **Ledger entries > Add**).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `fortune-telling-django/render.yaml`. Render asks for the API key secret, the webhook secret and a first staff user (`DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD`), generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Then add the webhook endpoint with the Render address (see [Webhooks](#webhooks)). The deployed demo keeps the made-up sign-in, so anyone with the address can be Mika or a reader.

### On Railway

Create a service from this repository with the root directory `fortune-telling-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `PURPLEUME_WEBHOOK_SECRET`, `DJANGO_SECRET_KEY`, `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` in the service's variables and give it a public domain.

## How it works

1. **The reader.** The reader's page says "available" every 10 seconds while the box is ticked; a reader counts as available for 30 seconds after that. The directory shows Available, In a reading or Away.
2. **Starting.** `POST /api/readings/` checks, in one transaction, that the reader is available and not in another reading, that the client has no reading still open or being charged, and that the balance covers at least one minute at the reader's rate. The `Reading` keeps the rate and the most minutes the balance covers (up to an hour), so a later change of rate does not change it. Its room is `reading-<uuid>`.
3. **Tokens.** Both pages ask `POST /api/readings/<id>/token/`. The view mints a token only for the client and the reader of a reading that has not ended, for its room, with the identity `user-<pk>`, grants written out (camera and microphone, no messages), `moderation: True` and 10 minutes to join. The browser never picks a room or an identity. `getToken` posts to the same view when the SDK reconnects; an ended reading gets no new token.
4. **Counting the minutes.** purpleUMe sends `participant.joined` and `participant.left` for every connection, with the time (`created`) and the connection's `sid`; `participant.left` also has `durationSeconds`. The view verifies the signature on `request.body` with `verify_webhook_request`, and stores the event id and the change to the connection's `Presence` row in one transaction, so a repeated delivery is applied once. The server counts the seconds during which a connection of the client and one of the reader were both in the room; a reconnect or a second tab counts once. Deliveries are not ordered: a `participant.left` that comes first gives the join time as `created` minus `durationSeconds`.
5. **The price.** The first 30 seconds together are free. From then on every started minute counts (30 to 60 seconds is one minute, 61 to 120 two), never more than the balance covered when the reading started. The rules are in [`readings/billing.py`](readings/billing.py), with their tests.
6. **The end.** A reading ends when either side presses End the reading, when the time together reaches what the balance covers (the client is removed with `Client(...).participants.remove(room, identity)` and the page says so), when the room has been empty for two minutes, when nobody joined within 30 minutes, or 30 minutes after the minutes it was started for. The server then closes the room with `rooms.close`, which disconnects whoever is still in it. Nothing after the end counts.
7. **The charge.** Once every connection has left, or a minute after the end if events are late, the server takes the minutes times the rate from the balance and writes a `LedgerEntry`, in one transaction that only one request can win.
8. **When the server does this.** After each webhook, on the status polls (each page asks every two seconds, and the server sweeps at most every 10 seconds per process), and in the container every 30 seconds with `python manage.py sweep --every 30` (started by [`start.sh`](start.sh)).
9. **Missed events.** If the app was down, `python manage.py catch_up --hours 24` reads `GET /v1/events` (kept for 30 days) through `Client(...).events.list_all`, applies the participant events that were not handled yet, and sweeps.
10. **Moderation.** The token turns moderation on for both. When purpleUMe flags a video, the SDK blurs it or shows black, and the page puts "Video hidden by moderation" over it. While your account's moderation is paused, the page says that video is not being checked.

## Webhooks

The minutes come from purpleUMe's webhook: **without it (and without `catch_up`), nothing is counted and every reading is charged nothing.**

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume/` and the events `participant.joined` and `participant.left`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the service's variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

This example shows the mechanics. Before you take real money:

- **Top-ups.** Here staff add credit in the admin. Call `service.credit(user, cents, note)` from your payment provider's webhook (for example Stripe's `checkout.session.completed`), after verifying it, and store the provider's id so it is applied once. Refunds and expiry of unused credit are yours to decide.
- **Your sign-in.** The demo's sign-in lets anyone be anyone. Replace `sign_in` and [`0002_demo_users.py`](readings/migrations/0002_demo_users.py) with your own users and `LoginView` (or your SSO).
- **Your terms.** Decide your rules for the free first seconds, a reading the reader ends early, a connection that fails, and refunds, and write them in your terms. Where you offer fortune telling or similar readings for money, consumer-protection rules can apply (prices shown in advance, vulnerable clients). Check them for the places you serve.
- **Late webhooks.** The charge is decided at most a minute after the end, from the events that arrived by then. If your endpoint was down, run `catch_up` and compare by hand, or wait longer before charging (`SETTLE_WAIT_SECONDS` in [`readings/billing.py`](readings/billing.py)). The balance limit is also checked from the webhooks, so a late `participant.joined` lets a reading run past it; the charge never goes past what the balance covered.
- **The database.** SQLite in `data/` is for trying the example; on Render and Railway that file is lost on every deploy, and so is every balance. Use PostgreSQL and add `select_for_update()` where [`readings/service.py`](readings/service.py) reads a reading or a wallet before changing it.
- **Rate limits.** Django's local-memory cache counts per process. With several servers, configure Redis or Memcached as the cache.
- **Moderation.** It looks at video only. Decide what readers may say and how clients report a reading. On the Free plan, moderation pauses at the [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit); with the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open` the reading goes on with video unchecked, with `closed` it goes on with sound only. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the dashboard. Once it is reached, new calls are refused and open ones are closed, also readings that were paid for.
- **DJANGO_SECRET_KEY.** When it is empty, the example derives one from the API key secret. Set your own; Render's Blueprint generates one.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` (or the service's variables) and restart |
| Start a reading is greyed out | The reader's page must be open with Available ticked. The directory refreshes every 30 seconds |
| `You have a reading that is still open or being charged.` | The last reading is charged up to a minute after it ends. Wait, or open it from Your readings and end it |
| The time together stays at 0:00 | The webhook does not reach the app: check the endpoint's address and events in the dashboard, and `PURPLEUME_WEBHOOK_SECRET`. Or run `python manage.py catch_up` |
| `Rejected a delivery` in the log | The signing secret is not the endpoint's, or a proxy changed the body |
| `token: HTTP 403` | The CSRF check failed: reload the page. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the billing rules (rounding, the free seconds, the cap, overlapping connections, events out of order, when a reading ends and when it is charged) and the flow with a test database and the purpleUMe REST API replaced by a fake: the pages, sign-in and CSRF, starting a reading (availability, balance, one at a time), the token only for the two people and its claims, the webhook counting and charging, a repeated delivery and a bad signature, the client removed when the balance is used up, a short reading costing nothing, charging once, the catch-up from the events API, and the sweep.

More: [documentation](https://purpleume.com/docs/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/), [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/).
