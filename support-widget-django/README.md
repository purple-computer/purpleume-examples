# Video support widget for any website (Django)

The [support-widget](../support-widget/) example written as a Django application. A site owner pastes one `<script>` tag into their pages, and a **Talk to us on video** button appears in the bottom right corner. A visitor who presses it waits in a queue; an agent, signed in to the Django site, sees them in a console, answers, and the two talk on camera. Each visitor gets a room of their own.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of these calls a month during the beta** (a visitor and an agent, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

Agents are users of the Django site with **Staff status**, signed in through Django's login page. This replaces the single `AGENT_PASSCODE` of the Node.js example.

| File | What it does |
| --- | --- |
| [`support/static/support/widget.js`](support/static/support/widget.js) | The widget: the button and the call panel in a shadow root, the queue, and the call with `@purpleume/rtc` |
| [`support/views.py`](support/views.py) | The widget's views (`call`, `wait`, `end`) with the origin check (CORS), and the console's views (`queue`, `accept`, `token`, `end`) for staff users |
| [`support/tickets.py`](support/tickets.py) | The queue in the database: one agent per visitor with `select_for_update`, the visitor's key, ending a call with `rooms.close` |
| [`support/calls.py`](support/calls.py) | The tokens of both sides and the REST client, with the [Python SDK](https://pypi.org/project/purpleume/) |
| [`support/models.py`](support/models.py), [`support/admin.py`](support/admin.py) | `SupportCall`: each visitor's call, also the record staff see in `/admin/` |
| [`support/templates/support/agent.html`](support/templates/support/agent.html), [`support/static/support/agent.js`](support/static/support/agent.js) | The agent console at `/agent/`: the queue, Answer, the call and screen sharing |
| [`support/templates/support/demo.html`](support/templates/support/demo.html) | The page at `/`, which stands for your customer's site |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise for the static files) and the settings for Render and Railway |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file, the database and the first agent:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/support-widget-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env             # then put the secret in it
   python manage.py migrate
   python manage.py createsuperuser
   ```

3. Start the server:

   ```sh
   python manage.py runserver
   ```

4. Open http://localhost:8000/agent/ and sign in as the user you created.
5. In a private window, open http://localhost:8000. That page stands for your customer's site. Press **Talk to us on video**, then **Start video call**. The visitor appears in the console; press **Answer**.

Use headphones or mute the speakers, or the two windows will feed back.

To try the widget on another site, add the site's origin to `ALLOWED_ORIGINS` in `.env`, for example `ALLOWED_ORIGINS=http://127.0.0.1:5500`, restart, and put the line from the demo page in that site's HTML. More agents are users with **Staff status**, added in http://localhost:8000/admin/.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `support-widget-django/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, `ALLOWED_ORIGINS` and the first agent (`DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD`), generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service's host name is allowed automatically.

### On Railway

Create a service from this repository with the root directory `support-widget-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `ALLOWED_ORIGINS`, `DJANGO_SECRET_KEY`, `TRUST_PROXY=1`, `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## Embed it

```html
<script src="https://support.example.com/static/support/widget.js" data-label="Talk to us on video" async></script>
```

| Attribute | What it does |
| --- | --- |
| `data-label` | The button's text. Default: `Talk to us on video` |
| `data-title` | The title of the call panel. Default: `Video support` |

The widget finds the server from its own `src`, so the line works on any page of an allowed site. When the call starts, it imports `@purpleume/rtc` 0.1.0-beta.4 from `cdn.jsdelivr.net`; the version in the URL pins it, because a script added to someone else's page cannot give its `import()` an integrity hash. If the site sets a Content Security Policy, add the server's origin to `script-src` and `connect-src`, and `https://cdn.jsdelivr.net` to `script-src`. Inside an `<iframe>`, the iframe needs `allow="camera; microphone; autoplay"`.

## How it works

1. **The button.** `widget.js` draws the button and the panel inside a shadow root, so the site's CSS and the widget's CSS do not touch each other. Nothing else is loaded until the visitor starts a call.
2. **The queue.** **Start video call** posts the visitor's name and the page they are on to `/api/visitor/call/`. The view saves a `SupportCall` and answers with its ticket and a random key that only this widget holds; the database keeps only the key's SHA-256. The widget asks `/api/visitor/wait/` every 2 seconds with both. A visitor who stops asking for 30 seconds (closed the tab) leaves the queue.
3. **Allowed sites.** Every widget request carries the page's `Origin`, which the page cannot change. The `widget_endpoint` decorator answers it, with CORS headers, only for the origins in `ALLOWED_ORIGINS` and for this server's own pages; the browser blocks the answer for any other site. These views are `csrf_exempt`: they use no cookies, and the ticket and key are what they check.
4. **Agents.** `/agent/` and the console's views need a signed-in staff user (`is_agent` in [`views.py`](support/views.py)); the console sends Django's CSRF token in the `X-CSRFToken` header.
5. **Answering.** The console lists the queue every 2 seconds. **Answer** posts to `/api/agent/accept/`, which locks the visitor's row with `select_for_update` inside a transaction and marks it accepted, so two agents cannot answer the same visitor: the second gets 409. The room is `support-<ticket>`, a new one for each visitor; it starts when the first of the two joins.
6. **Tokens.** The agent gets a token with the answer; the widget gets its own on its next `wait`. Both are signed locally with `AccessToken.mint`, for that room only, with identities the server chose (`agent-<user id>`, `visitor-<ticket>`). The agent's token allows `camera`, `microphone` and `screen`; the visitor's only `camera` and `microphone`. Each side passes `getToken` to `Room.connect`, so a reconnect gets a new token from the same ticket.
7. **The call.** Both publish the camera and the microphone. Remote video arrives in `trackSubscribed`. The agent can share their screen with `publishScreen`; the widget shows the newest video, so the screen covers the agent's camera while it is shared.
8. **Hanging up.** Either side posts to its `end`. When the call had been answered, the view closes the room with `rooms.close`, which disconnects whoever is still in it, and the call is marked ended.

## Before you go live

- **Who is an agent.** Every active staff user can answer. To narrow it, change `is_agent` to check a group or a permission of your own, for example `user.has_perm("support.change_supportcall")`.
- **Who may call.** Any visitor of an allowed site can join the queue, a few times per IP address. A script outside a browser can send any `Origin`, so the origin check decides which sites can embed the widget; it does not stop a determined caller. If your customers are signed in to their site, have that site's server vouch for them (for example a signed value in a `data-` attribute that your server checks).
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of callers cannot run up your bill.
- **Moderation.** Visitors are strangers to your agents. Turn moderation on in the project, or pass `moderation=True` in the visitor's token in [`calls.py`](support/calls.py), if agents should not see what the camera shows unchecked.
- **IP addresses.** The limit on calls counts the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's and Railway's do.
- **The database.** SQLite in `data/` is lost when a Render or Railway container is replaced, and is one file for one server. Use PostgreSQL in `DATABASES` for a real service; `select_for_update` then locks the row for real. The request limits count in each process's memory (`CACHES`); use Redis or the database cache when you run several.
- **The secret.** It stays in the server's environment. `widget.js`, the console and the templates never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `no such table: support_supportcall` | Run `python manage.py migrate` |
| The console sends you to the login page | Sign in as a user with **Staff status** (`createsuperuser`, or tick it in `/admin/`) |
| `Cannot reach the support server from this site` | Add the site's origin (`https://www.example.com`, no path) to `ALLOWED_ORIGINS` and restart or deploy again |
| No button on the site | Check the `src` of the script tag, and the site's Content Security Policy (`script-src`) |
| The panel stays on `Connecting...` | The site's Content Security Policy blocks `https://cdn.jsdelivr.net`; add it to `script-src` |
| `every agent is busy, try again in a few minutes` | 50 people are waiting already. Answer some, or raise `MAX_WAITING` in [`tickets.py`](support/tickets.py) |
| `too many requests, slow down` | One IP address started more than 5 calls in 10 minutes. Wait, or change the limit in `visitor_call` in [`views.py`](support/views.py) |
| `DisallowedHost` | Add your domain to `DJANGO_ALLOWED_HOSTS` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests of the widget's views (allowed and refused origins, the preflight, the visitor key, cleaning the name and page, the limits, the visitor's token) and of the console (staff only, the queue, one agent per visitor, the agent's token and its sources, hanging up and closing the room, the CSRF check), with a test database and a stand-in for purpleUMe's REST API. They need no purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
