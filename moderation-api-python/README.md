# Moderation API, in Python (FastAPI)

A small FastAPI server that your staff's tools call to look after moderation: it reads and changes the project's moderation settings, lists the moderation incidents, and removes or bans a participant. The tools send a passcode; the server holds the API key secret and calls the REST API with the [`purpleume`](https://purpleume.com/docs/server-sdks/) package. The same server exists in [Node.js](../moderation-api-node/), [Go](../moderation-api-go/) and [PHP](../moderation-api-php/), with the same routes. For a console with pages, see [moderation-admin](../moderation-admin/).

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

These calls are not metered: purpleUMe counts minutes while people are in rooms, and moderation minutes for the video it checks. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=moderation-api-python&project-name=moderation-api-python&repository-name=moderation-api-python&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20API%20key%20secret%20(pum_sk_...)%20of%20the%20project%20you%20moderate%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fmoderation-api-python%23run-it)

The button copies this folder to your GitHub account and asks for the two values; Vercel finds the FastAPI `app` in `app.py` and installs `requirements.txt`. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | The FastAPI routes, the passcode as a dependency of the staff router, and the answers to purpleUMe's errors |
| [`rules.py`](rules.py) | The checks of what a caller sends: the passcode, the incident filters, the settings (turned into keyword arguments of the SDK) |
| [`test_app.py`](test_app.py), [`test_rules.py`](test_rules.py) | Tests of the routes with a stand-in for the REST client, and of the checks |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The image (uvicorn on Python 3.12) and the settings for Railway |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a project with rooms to look at. Any of the other examples, for example [quickstart](../quickstart/), can make some.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project you want to moderate. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/moderation-api-python
   python -m venv .venv
   . .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `ADMIN_PASSCODE`, then start the server:

   ```sh
   python app.py
   ```

4. Call it from another terminal (put your passcode in `P`):

   ```sh
   P='your passcode'
   curl -H "Authorization: Bearer $P" http://localhost:3000/moderation/settings
   curl -H "Authorization: Bearer $P" 'http://localhost:3000/moderation/incidents?limit=10'
   curl -X PATCH -H "Authorization: Bearer $P" -H 'content-type: application/json' \
     -d '{"actions":{"sexual":"block"}}' http://localhost:3000/moderation/settings
   ```

5. Start a call in another example of the same project, then take someone out of it with their room and identity:

   ```sh
   curl -X DELETE -H "Authorization: Bearer $P" http://localhost:3000/rooms/quickstart/participants/alice
   curl -X DELETE -H "Authorization: Bearer $P" 'http://localhost:3000/rooms/quickstart/participants/alice?ban=true'
   ```

## How it works

| Route | REST API | SDK |
| --- | --- | --- |
| `GET /healthz` | none | none |
| `GET /moderation/settings` | `GET /v1/moderation/settings` | `client.moderation.get_settings()` |
| `PATCH /moderation/settings` | `PATCH /v1/moderation/settings` | `client.moderation.update_settings(**patch)` |
| `GET /moderation/incidents?room=&since=&limit=&cursor=&region=` | `GET /v1/moderation/incidents` | `client.moderation.list_incidents(**query)` |
| `DELETE /rooms/{room}/participants/{identity}?ban=true&region=` | `DELETE /v1/rooms/{room}/participants/{identity}` | `client.participants.remove(room, identity, ban=..., region=...)` |

1. **The passcode.** Every route but `/healthz` belongs to an `APIRouter` with a dependency that wants `Authorization: Bearer <ADMIN_PASSCODE>`. The comparison takes the same time whatever is sent. Without the right passcode the answer is `401` and purpleUMe is not called.
2. **Settings.** `GET` answers with the settings as the REST API returns them (the SDK keeps that JSON in `.raw`). `PATCH` takes the same JSON as `PATCH /v1/moderation/settings`: `enabled`, `mode` (`auto`, or `fixed` on a paid plan), `failMode`, `actions` and `thresholds` per category (`sexual`, `violence`, `dangerous`), `sources`, `allowTokenOverride`, `allowRemoteProcessing` and `allowExternalProcessing`. `rules.py` checks every field and turns it into the SDK's keyword argument (`failMode` into `fail_mode`); anything it does not know is refused with `400` before a request is made. Only the fields you send change, and in `actions` and `thresholds` only the categories you send. Changes apply to rooms in progress within seconds; `mode` to rooms opened afterwards.
3. **Incidents.** One page, newest first, as `{ "data": [...], "nextCursor": ... }`. Pass `nextCursor` back as `cursor` for the next page; it is `null` on the last one. The REST API filters by room, time (`since`) and region. An incident has the time, the category and score, the action applied, the room, the participant's identity and the track's source. purpleUMe stores no frames.
4. **Remove and ban.** Without `ban` the participant is disconnected and can join again at once with a token they still hold. With `?ban=true` the identity also cannot join this room again until the tokens it holds expire. Both answer `204`.
5. **Errors.** The SDK raises `APIError` subclasses (`NotFoundError`, `PermissionDeniedError`, ...); an exception handler answers with the same status and code and the `requestId` to quote to support, and a `5xx` becomes `502`. A missing `PURPLEUME_API_SECRET` or `ADMIN_PASSCODE` is a `500` that says which.
6. **Blocking calls.** The SDK's `Client` is blocking. The routes that call it are plain `def` functions, which FastAPI runs in its thread pool; the one `async` route hands the call to the thread pool itself.
7. **Audit log.** Every change of settings, remove and ban is written to standard output as one JSON line.

## Before you go live

- **Who may call it.** One passcode is shared by everyone who has it. Put the server behind your company's sign-in (an identity-aware proxy, or your own accounts with a moderator role), and add a limit on failed attempts per address. Rotate the passcode when someone leaves.
- **A record of decisions.** Keep who removed or banned whom, when and why, in your database, so that you can answer appeals. Here, decisions go to the log only.
- **Banning from your service.** A ban keeps an identity out of one room until its tokens expire. To keep a person out of everything, put them on your own blocklist and have your token server refuse them. Keep token lifetimes short, so that a ban takes hold soon.
- **Reports from users.** purpleUMe moderates video. Reports about chat, audio or behaviour come from your users: receive them in your application and act on them with this remove and ban.
- **What moderation does not do.** It does not detect child sexual abuse material or estimate age, and its models make mistakes in both directions. A flag is a score above a threshold. Read [moderation](https://purpleume.com/docs/moderation/) before you choose actions and thresholds.
- **Personal data.** Identities and incident times are personal data in many places. Decide who may read them and how long your logs keep them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE` | Add it to `.env` and restart, or to the environment of the deployment |
| `401 unauthorized` from this server | Send `Authorization: Bearer <passcode>` with the value of `ADMIN_PASSCODE` |
| `401` with `"error":"unauthorized"` and a `requestId` | purpleUMe refused the secret: check that it is complete and that the key has not been revoked |
| `404 not_found` on DELETE | Nobody with that identity is in that room now, or the room is in another region: add `?region=` |
| `403 payment_method_required` when saving `mode` `fixed` | Fixed mode needs a paid plan (Pro or above) |
| No incidents | Nothing was flagged in this project in the last 90 days, or moderation is off: see `enabled` in the settings |

## Test

```sh
pip install -r requirements-dev.txt
python -m pytest -q
```

runs the tests of the routes with a stand-in for the REST client (the passcode, the settings, the filters, remove and ban, purpleUMe's errors) and of the checks in `rules.py`.

More: [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
