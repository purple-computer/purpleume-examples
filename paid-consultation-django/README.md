# Paid video consultation in Django

The [paid-consultation](../paid-consultation/) example written as a Django project. A consultant publishes time slots with a price. A client books one and pays with Stripe Checkout; the booking becomes paid only when Stripe's signed webhook says so. From five minutes before the start, both join a one-to-one video call, and at the end of the slot the room is closed. Slots and bookings are rows in Django's database; the views mint tokens and close rooms with the [`purpleume`](https://pypi.org/project/purpleume/) package, create Checkout Sessions and verify webhooks with [`stripe`](https://pypi.org/project/stripe/), and the booking page joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) from a CDN.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`consultations/purpleume.py`](consultations/purpleume.py) | The token for one booking (the room and the identity from the server), and closing the rooms of consultations that have ended |
| [`consultations/checkout.py`](consultations/checkout.py) | The Stripe Checkout Session for a booking, and the webhook: signature checked on the raw body, each event applied once |
| [`consultations/rules.py`](consultations/rules.py) | When a token may be given and for how long, and what a slot may be |
| [`consultations/models.py`](consultations/models.py) | `Slot`, `Booking`, `StripeEvent`, and the steps that hold, pay for and release a slot in one transaction |
| [`consultations/views.py`](consultations/views.py) | The pages and the JSON views: slots, bookings, tokens, the consultant's sign-in, the webhook and `/api/cron/close-rooms` |
| [`consultations/management/commands/close_rooms.py`](consultations/management/commands/close_rooms.py) | `python manage.py close_rooms`, for a scheduler on a machine with a shell |
| [`consultations/static/consultations/consultation.js`](consultations/static/consultations/consultation.js) | The booking page for both sides: the status, a countdown and the call |
| [`consultations/static/consultations/home.js`](consultations/static/consultations/home.js), [`consultant.js`](consultations/static/consultations/consultant.js) | The client's list of free times, and the consultant's sign-in and slots |
| [`consultations/tests/test_consultations.py`](consultations/tests/test_consultations.py) | Tests of the rules, the sign-in, booking, the webhook, tokens and closing rooms |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise for the page scripts), its start script, and the Render and Railway settings |

## Run it

You need Python 3.12 or later, a purpleUMe account, a Stripe account and the [Stripe CLI](https://docs.stripe.com/stripe-cli). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/paid-consultation-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   python manage.py migrate
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, and a passcode of 12 or more characters as `CONSULTANT_PASSCODE`.
5. Forward Stripe's webhooks to your computer. In a second terminal:

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to 127.0.0.1:8000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Start the server:

   ```sh
   python manage.py runserver
   ```

7. Open http://localhost:8000/consultant, sign in with the passcode, and publish a slot that starts in a few minutes.
8. Open http://localhost:8000 in a private window, book the slot, and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the booking page, which says "Paid" as soon as the webhook arrives (`stripe listen` shows it).
9. From five minutes before the start, press Join on the booking page and on the consultant's page (Open next to the booking). At the end of the slot the call ends for both.

Use headphones or mute the speakers, or the windows will feed back. Stripe's other [test cards](https://docs.stripe.com/testing) show a declined payment or one that asks for 3D Secure.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `paid-consultation-django/render.yaml`. Render asks for the purpleUMe secret, the consultant passcode, the Stripe secret key and the webhook signing secret (leave that one empty at first), generates `DJANGO_SECRET_KEY` and `CRON_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Then:

1. In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your service>.onrender.com/api/webhooks/stripe` and the events `checkout.session.completed` and `checkout.session.expired`.
2. Put the endpoint's signing secret (`whsec_...`) in the service's `STRIPE_WEBHOOK_SECRET`.
3. Have a scheduler call `GET https://<your service>.onrender.com/api/cron/close-rooms` with the header `Authorization: Bearer <CRON_SECRET>` every few minutes: a Render Cron Job, or any other scheduler.

Until the webhook is set up, clients can pay but their bookings stay "waiting for Stripe".

### On Railway

Create a service from this repository with the root directory `paid-consultation-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CRON_SECRET` and `DJANGO_SECRET_KEY` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically. Add the Stripe webhook endpoint and the scheduler as for Render, with the Railway domain.

## How it works

1. **Slots.** The consultant signs in with the passcode (a mock sign-in: a flag in Django's session that changes with the passcode) and publishes slots of 15 to 120 minutes with a price. Slots cannot overlap.
2. **Booking.** When a client books, the server holds the slot for them in one transaction and creates a Stripe Checkout Session with the booking id in its metadata. The Session expires after 30 minutes and the hold lasts a minute longer, so two people can never pay for the same slot. The client gets a random id in Django's session; the booking page opens only in that browser.
3. **Payment.** Stripe sends the client back to the booking page, but that only shows the status: anyone could open that address. The booking becomes paid only when the webhook `checkout.session.completed` arrives with `payment_status: paid`, its signature verified on `request.body` with `stripe.Webhook.construct_event`, for the Checkout Session the server created for that booking. `checkout.session.expired` frees the slot again. A delivery that arrives twice is applied once (the event id is saved), and other event types are accepted and ignored. The webhook view is the one view without Django's CSRF check: Stripe's signature takes its place.
4. **Tokens.** The server gives a token only for a paid booking, and only from five minutes before the start until the end. The server decides the room (a new one for each booking) and the identity (`consultant` or `client`); the browser sends neither. A token is valid for ten minutes, and never past the end of the slot, so nobody can come back into the room after the end with an old token. The SDK asks for a new token (`getToken`) when it has to reconnect.
5. **The end.** At the end of the slot each page leaves the call by itself, and the server closes the room with `rooms.close`, which disconnects whoever is still in it. The server does this in two ways:
   - **On requests.** Before answering the pages' requests, the server closes the rooms of the consultations that have ended (at most once every 30 seconds). The booking pages ask for the status every 20 seconds, so while anyone is still on the page, the room is closed within about a minute of the end.
   - **From a scheduler.** `GET /api/cron/close-rooms` does the same, and so does `python manage.py close_rooms`. With `CRON_SECRET` set, the endpoint accepts only `Authorization: Bearer <CRON_SECRET>`; without it, anyone may call it, since it only closes rooms whose time is over.
6. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
7. **CSRF and limits.** The pages set the `csrftoken` cookie and the scripts send it in the `X-CSRFToken` header. The endpoints count requests per client and per IP address in Django's cache. The consultant's sign-in allows 10 tries per IP address in 10 minutes.

Compared with the Next.js example: slots and bookings are in Django's database instead of memory or Upstash Redis; the client id and the consultant's sign-in are in Django's session instead of cookies of their own; Vercel Cron in `vercel.json` becomes `/api/cron/close-rooms` for the scheduler of your host, plus a management command. The rooms are closed while the request is answered rather than after it. The pages are plain JavaScript modules instead of React.

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the consultant's passcode with Django's own users. Give clients an account, or e-mail them a link to their booking: here a booking opens only in the browser it was made in.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Refunds and no-shows.** Decide your rules for cancellations, refunds and people who do not come, and write them in your terms. This example has no cancellation or refund flow; refund from the Stripe dashboard. If the log ever shows `paid for a taken slot`, refund that payment.
- **Receipts and records.** Turn on Stripe's e-mail receipts, and keep bookings for as long as your accounting requires.
- **The database.** SQLite in `data/` is for trying the example. On Render and Railway that file is lost on every deploy, bookings included. Use PostgreSQL (or a persistent disk) before you take payments.
- **Time zones.** Times are stored in UTC and shown in each visitor's own time zone. Say so on your pages, and send confirmations with the time zone written out.
- **Closing rooms on time.** Without a scheduler, rooms are closed only while someone has a page of the site open. Schedule `/api/cron/close-rooms` every few minutes.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid consultation continues with sound only. The page shows a notice meanwhile. Choose which your clients should get, or move to a paid plan.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also consultations that were paid for: set it high enough for your booked hours.
- **One process.** The rate limits count in the memory of the one Gunicorn process that [`start.sh`](start.sh) starts. With more processes or machines, use Redis or the database as Django's cache.
- **IP addresses.** On Render and Railway the example takes the visitor's address from `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`. Behind Render or Railway, the example trusts `X-Forwarded-Proto` and marks the cookies `Secure`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY` or `Set CONSULTANT_PASSCODE` | Add it to `.env` (or the service's variables) and restart |
| The booking stays "Waiting for Stripe to confirm the payment" | The webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between Stripe and the application changed the body |
| `This booking does not exist, or it was made in another browser` | Open the booking page in the browser you booked in |
| Join is greyed out | It opens five minutes before the start. Check the computer's clock and time zone |
| `The server answered 403.` | The CSRF check failed: reload the page. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `Bad Request (400)` on every page | The host name is not in `ALLOWED_HOSTS`: add it to `DJANGO_ALLOWED_HOSTS` |
| Join does nothing, and the console says `Failed to find a valid digest in the 'integrity' attribute` | The CDN file and the hash in `booking.html` do not match. Copy both from this repository again |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with made-up secrets: the token and slot rules, the consultant's sign-in and its limit, publishing and removing slots, holding a slot, the Checkout Session's parameters (Stripe's client is replaced), webhooks signed the way Stripe signs them (wrong secret, old timestamp, wrong session, repeated delivery, expiry), who may open a booking, the tokens' room, identity and lifetime, closing ended rooms from the scheduler, the command and the pages, and the CSRF check. No request goes to purpleUMe or Stripe. The page scripts have no unit tests here.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
