# A token endpoint in Django

In a Django project, the users, the rooms they belong to and their roles are already in the database. This example turns that into purpleUMe connection tokens: a view reads the user's `Membership` of a room, maps its role to grants, and signs a short-lived token with the [`purpleume`](https://pypi.org/project/purpleume/) package. Staff manage rooms and members in the Django admin, and deleting a membership takes that person out of the live room.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`rooms/models.py`](rooms/models.py) | `Room` (the purpleUMe room name and its `max_resolution`) and `Membership` (user, room, role: host, speaker or viewer) |
| [`rooms/grants.py`](rooms/grants.py) | The role-to-grants table and the token lifetime |
| [`rooms/views.py`](rooms/views.py) | `POST /api/rooms/<slug>/token/`, the room page and the list of your rooms |
| [`rooms/signals.py`](rooms/signals.py) | When a membership is deleted, removes that participant from the live room through the REST API |
| [`rooms/admin.py`](rooms/admin.py) | Rooms with their members inline, in the Django admin |
| [`rooms/templates/rooms/room.html`](rooms/templates/rooms/room.html) | The room page: joins with `@purpleume/rtc` from a CDN, sends the CSRF token with each token request |
| [`rooms/test_token.py`](rooms/test_token.py) | Tests per role, for non-members, CSRF and the removal on delete |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn, WhiteNoise for the admin's files), its start script, and the Render and Railway settings |

## Run it

You need Python 3.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment, create your `.env` file and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env             # then put the secret in it
   python manage.py migrate
   python manage.py createsuperuser
   ```

3. Start the server and open the admin at http://localhost:8000/admin/ (with `DJANGO_DEBUG=1` in `.env` for the admin's styles):

   ```sh
   python manage.py runserver
   ```

4. In the admin, add a second user. Add a **Room** (for example title "Stand-up", name `team-standup`) and, in the same form, a membership with the role **Host** for each user.
5. Sign in at http://localhost:8000/ as each user, one in a normal window and one in a private window, open the room and click **Join**. Use headphones, or the two windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-django/render.yaml`. Render asks for the API key secret and a first staff user (`DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_PASSWORD`), generates `DJANGO_SECRET_KEY`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service's host name is allowed automatically.

### On Railway

Create a service from this repository with the root directory `token-django`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `DJANGO_SECRET_KEY`, `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` in the service's variables and give it a public domain; `RAILWAY_PUBLIC_DOMAIN` is allowed automatically.

## How it works

1. **Membership is the permission.** The token view looks up the `Membership` of `request.user` in the room with that slug. A user who is not a member gets 404, the same answer as for a room that does not exist. Signed-out requests get 401 instead of a redirect.
2. **Role to grants.** [`rooms/grants.py`](rooms/grants.py) maps host to camera, microphone and screen; speaker to camera and microphone; viewer to `publish=False` and no sources. Nobody gets `message`, because the page has no chat. Every field is written out, because anything left out is allowed.
3. **The token.** `AccessToken(settings.PURPLEUME_API_SECRET).mint(room=room.name, identity=f"user-{user.pk}", name=..., ttl=600, grants=..., max_resolution=room.max_resolution)`. The identity is the user's primary key, the same in every token, so a reconnect is the same participant.
4. **CSRF stays on.** The room page sets the `csrftoken` cookie (`ensure_csrf_cookie`), and the page's script sends it in the `X-CSRFToken` header with each `fetch`. The view is `require_POST` and `never_cache`.
5. **getToken.** The page passes `getToken` to `Room.connect`; the SDK posts to the same view when it reconnects, and the view checks the membership again.
6. **Taking someone out.** A token stays valid until its ttl ends even after the membership is deleted, so a `post_delete` signal calls `Client(...).participants.remove(room.name, identity)` once the delete is committed. Their next reconnect is refused by the view.
7. **The container.** [`start.sh`](start.sh) runs `migrate`, creates the first staff user from `DJANGO_SUPERUSER_USERNAME` and `DJANGO_SUPERUSER_PASSWORD` when they are set, and starts Gunicorn. WhiteNoise serves the admin's files.

## Before you go live

- **The database.** SQLite in `data/` is for trying the example. On Render and Railway that file is lost on every deploy, members included. Use PostgreSQL (or a persistent disk) before you add real rooms.
- **DJANGO_SECRET_KEY.** When it is empty, the example derives one from the API key secret. Set your own; Render's Blueprint generates one.
- **Mobile apps.** A native app has no CSRF cookie. Give it a separate endpoint authenticated with Django REST Framework tokens (or your API auth) instead of exempting this view from CSRF.
- **1080p.** `max_resolution="1080p"` on a room is for the Business plan and up; Free and Pro projects refuse those tokens.
- **Rate limits.** Put a per-user limit on the token view (django-ratelimit, or your proxy), and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`. Behind Render or Railway, the example trusts `X-Forwarded-Proto` and marks the cookies `Secure`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` (or the service's variables) and restart |
| The admin has no styles | Run with `DJANGO_DEBUG=1` on your computer; in the image, WhiteNoise serves them |
| `You are not a member of any room yet` | Add a membership for this user in the admin |
| `token: HTTP 403` | The CSRF check failed: open the room page again so it sets the `csrftoken` cookie. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `Bad Request (400)` on every page | The host name is not in `ALLOWED_HOSTS`: add it to `DJANGO_ALLOWED_HOSTS` |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked |
| `forbidden` when joining | The room asks for `1080p` and the project's plan does not allow it (`plan_resolution_limit`), or its `max_resolution` was changed while people were in it (`room_resolution_mismatch`): wait until the room is empty |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the grants of each role, 404 for non-members, the CSRF check, `max_resolution` from the room, and the removal from the live room when a membership is deleted (with the REST client replaced). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [server SDKs](https://purpleume.com/docs/server-sdks/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/).
