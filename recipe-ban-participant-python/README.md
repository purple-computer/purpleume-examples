# Remove and ban a participant, from Python

A host bans someone from a call. The **Ban** button asks a FastAPI server, which checks that the caller is a host of that room, writes the ban to your own list, and removes the person with `participants.remove(room, identity, ban=True)` of the [`purpleume`](https://pypi.org/project/purpleume/) package. purpleUMe disconnects them and refuses that identity in that room for a while; your list refuses them a token for as long as you chose, in that room or in every room.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Banning someone costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-ban-participant-python&project-name=recipe-ban-participant-python&repository-name=recipe-ban-participant-python&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-ban-participant-python%23run-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the ban list, and asks for two values: your API key secret and a host passcode. Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | `POST /api/ban` (the recipe), `POST /api/token` that refuses a banned identity, `POST /api/bans` and `POST /api/unban` for hosts, the ban list (Upstash Redis or memory), `GET /healthz` |
| [`public/index.html`](public/index.html) | The call page with `@purpleume/rtc`: **Ban** on everyone's tile for hosts, the length and scope of the ban, the list with **Lift** |
| [`test_app.py`](test_app.py) | Tests of the cookie, the host check, the ban, the token refusal, lifting and the Redis commands |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-ban-participant-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET` and choose a `HOST_PASSCODE` of at least 12 characters. Leave the Redis values empty to keep bans in memory, or copy them from a database at [upstash.com](https://upstash.com/). Start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000 in a normal window, type a name and the host passcode, and click **Join**. Open it in a private window and join the same room without the passcode. Use headphones or mute the speakers, or the two windows will feed back.
5. In the host's window, click **Ban** on the guest's tile. In the private window, click **Join** again: the page says until when you are banned.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-ban-participant-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the service's variables, and give it a public domain. Without Redis the list lives in the one container and is lost when it restarts.

## How it works

1. **An identity that comes back.** A ban is only worth something if the banned person returns as the same identity. Without a sign-in, `/api/token` gives each browser an HttpOnly cookie with a random id and an HMAC of it, and the identity is `user-<id>`. The page never chooses it. In your application it is your user id.
2. **The host.** With the right `HOST_PASSCODE`, `/api/token` also returns a host key: an HMAC of the room and the caller's identity. `/api/ban`, `/api/bans` and `/api/unban` need it together with the caller's cookie, so the key alone, or a key from another room, does nothing. Five wrong passcodes from one address in ten minutes answer 429.
3. **The ban.** `/api/ban` first writes `{until, everywhere, reason, by, at}` to the list (the field is `<room>|<identity>`, or `*|<identity>` for every room), so a token request that arrives a moment later is already refused. Then it calls `client.participants.remove(room, identity, ban=True)`, which is `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`. If the person had left already, the API answers `not_found` and the list alone keeps them out.
4. **What people see.** The banned person's SDK gets `disconnected` with the reason `kicked` and does not reconnect; the page says a host removed them. Everyone else gets `participantLeft` with the reason `banned` (a removal without ban says `kicked`), and their tile goes away.
5. **The token route.** Before signing anything, `/api/token` looks up the room's field and the every-room field. A live ban answers 403 `banned` with its end time, and the page shows it.
6. **Lifting.** `/api/unban` deletes the field from the list. Expired bans are dropped when the list is read.
7. **Blocking calls.** The routes are plain `def` functions, so FastAPI runs the SDK call and the Redis request in its thread pool. The Redis store uses Upstash's REST API with `urllib`, so it needs no extra package.

## Two bans, and how long each lasts

| | purpleUMe's ban (`ban=True`) | Your list |
| --- | --- | --- |
| Where | The room the remove was made in | One room, or every room |
| How long | Until the tokens issued for that identity have expired; a token lives at most 24 hours | As long as you choose (here 1 to 720 hours) |
| What it stops | Joining that room with any token for that identity, also one signed elsewhere | Your token route handing out a token |
| Lifting it early | It ends by itself, on time | Delete the entry |

Both are needed. Your list keeps someone out longer and in other rooms; purpleUMe's ban stops a token they already hold, or one that another part of your system signs, from working in that room. Because purpleUMe's ban cannot be lifted early, **Lift** here lets your route issue tokens again, but the person can only rejoin that room once their earlier tokens have expired. The tokens here live 10 minutes.

## Before you go live

- **Your sign-in.** The cookie and the passcode stand in for your users. Clearing cookies gives a new identity here; with your sign-in it does not. Store who hosts each room, check it with your session in `require_host()`, and take identities from user ids.
- **Bans by staff, reports and moderation.** Call the same two steps (your list, then remove with `ban=True`) from a staff page, from a report your app collects, or from a `moderation.flagged` [webhook](https://purpleume.com/docs/webhooks/) for the categories you choose. Moderation looks at video only, so decide which flags ban at once and which wait for a person.
- **An audit trail.** The routes write who banned or lifted whom to the log. Keep it in your database with the reason.
- **Redis.** On Vercel each request can run in another instance, so the list must be in Redis; the routes answer 500 without it. One hash is fine for thousands of bans; for more, give each ban its own key with an expiry.
- **The passcode limit.** It counts in memory, per instance. Add your platform's rate limiting.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`. Behind HTTPS the cookie is sent with `Secure`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set HOST_PASSCODE to 12 or more characters` | Add the value to `.env` or to the project's environment variables, and restart |
| `Add an Upstash Redis database to the project` | On Vercel, add one under **Storage**, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `Redis: ...` or a 500 in the server log | The Redis URL or token is wrong |
| `wrong host passcode` | Type the passcode exactly; leave the field empty to join as a guest |
| `Could not ban: only a host of this room can do this` | You joined without the passcode or in another room, or the cookie changed. Leave and join again as host |
| `You are banned from this room until ...` | That is the list working. A host can **Lift** it |
| `forbidden: the identity is banned from this room` after **Lift** | That is purpleUMe's ban, which ends when the person's earlier tokens have expired |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a fake REST client and a made-up secret: the cookie keeps an identity and a forged one is replaced, wrong passcodes are limited, only a host of the room can ban, a ban calls `remove` with `ban=True` and refuses the next token in that room only, a ban from every room applies elsewhere and can be lifted, someone who already left is still banned, expired bans drop out, and the Redis store sends the right Upstash commands. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [reconnection and disconnect reasons](https://purpleume.com/docs/reconnection/).
