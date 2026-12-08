# Remove a participant from Python

A host page that removes someone from a call, from a FastAPI server. `remove_participant()` in [`app.py`](app.py) calls `participants.remove(room, identity)` of the [`purpleume`](https://pypi.org/project/purpleume/) package, or `participants.remove(room, identity, ban=True)` to keep that identity out of the room, and logs who did it. The people still in the call see who was removed, and why, from the `participantLeft` event. A join page and a webhook receiver are there so you can try it.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Removing someone costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-kick-participant-python&project-name=recipe-kick-participant-python&repository-name=recipe-kick-participant-python&env=PURPLEUME_API_SECRET,HOST_PASSCODE,ROOM_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20host%20passcode%20and%20a%20room%20passcode%2C%20each%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-kick-participant-python%23run-it)

The button copies this folder to your GitHub account and asks for three values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | `remove_participant()`, `POST /api/rooms/{room}/remove` and `GET /api/rooms/{room}/participants` for the host, `POST /api/token` for the join page, the webhook receiver, `GET /healthz` |
| [`public/host.html`](public/host.html), [`public/host.js`](public/host.js) | The host page: who is in the room, **Remove** and **Remove and ban** |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The join page: a call with `@purpleume/rtc`, and a line for each person who leaves, with the reason |
| [`test_app.py`](test_app.py) | Tests of the passcodes, the removal, the token and the webhook |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-kick-participant-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, and choose a `HOST_PASSCODE` and a `ROOM_PASSCODE` of at least 12 characters each. Start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000 in two windows and join the room `demo` in both, with different names and the room passcode. Use headphones or mute the speakers, or the two windows will feed back.
5. Open http://localhost:3000/host.html, type the host passcode and click **Show who is in the room**. Click **Remove** next to one of them: that window says the host removed it, and the other one says who was removed. Join again with the same name, and this time click **Remove and ban**: joining again is refused.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-kick-participant-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `ROOM_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **One function removes people.** `remove_participant(room, identity, ban=..., actor=...)` calls `client.participants.remove(room, identity, ban=ban)`, which is `DELETE /v1/rooms/{room}/participants/{identity}` (with `?ban=true`), and writes one JSON line with the room, the identity and who asked. A host in the call and your support staff answering a report later go through the same function, so the log has every removal.
2. **Who may remove.** The host page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. The `host` dependency compares it with `HOST_PASSCODE` in constant time before the route runs; the API key secret never leaves the server. The routes are plain `def` functions, so FastAPI runs the blocking SDK call in its thread pool and the event loop is not held up.
3. **Who is there.** `GET /api/rooms/{room}/participants` calls `participants.list_all(room)` for the identities and names the host chooses from. A room nobody is in answers `not_found`, shown as an empty room.
4. **Remove, or remove and ban.** Without `ban`, the participant is disconnected and can join again at once with a token they still hold. With `ban=True` the identity cannot join this room again until the tokens it holds expire; in our tests a token minted after the ban was refused too. A participant who left in the meantime answers `not_found`, which the page shows as "Not in the room any more".
5. **What the others see.** In the removed window, `disconnected` fires with the reason `kicked`. Everyone else gets `participantLeft` with `reason` `kicked` or `banned`, and the page writes "Bob was removed by the host."
6. **The join page.** `POST /api/token` checks `ROOM_PASSCODE` and mints a token for the room typed on the page. The identity is made from the name, so the same name comes back as the same identity and the ban shows. In your application the identity is your user id.

## Webhooks (optional)

The removal is in the log as soon as the REST call returns. The webhook adds a confirmation from purpleUMe's side.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume` and the event `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The receiver verifies the signature over the raw body with `verify_webhook`, skips event ids it has already seen, and for a `participant.left` with the reason `kicked` or `banned` writes a `removal_confirmed` line. In your application, mark the removal row as done there.

## Before you go live

- **Your sign-in.** The two passcodes stand in for your accounts. Load the signed-in user in the `host` dependency and check that they host this room, or have a staff role, before calling `remove_participant()`.
- **Keeping someone out.** A ban keeps the identity out of one room for a limited time. For someone who should not come back to your service, mark the account on your side and have your token endpoint refuse it. Keep token lifetimes short.
- **A record of removals.** Insert a row with the room, the identity, who removed them, when and why, where `audit()` prints a line. Support needs it to answer "why was I removed".
- **Reports from users.** purpleUMe moderates video only. Reports about chat, audio or behaviour come from your users: receive them in your application and act on them with this same function.
- **Webhook event ids.** Store the ids you have handled in your database. This example keeps them in memory, which a restart or a second instance forgets.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set HOST_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Type the host passcode on the host page and the room passcode on the join page |
| `Nobody is in demo right now.` while people are in a call | They joined another room name, or with a token of another project |
| `Not in the room any more` | The participant left before you clicked |
| `You cannot join this room for now.` | That name was removed with ban. Use another name, or wait until its tokens expire |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait on the join page | Run the [network test](https://purpleume.com/network-test/) |
| The webhook answers 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the signing secret of that endpoint |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a fake REST client and a made-up secret: the host routes refuse a missing or wrong passcode before any REST call, remove and ban are passed on and logged, a participant who left answers 404, the token names the room and the identity from the name, and the webhook skips repeated deliveries and refuses a bad signature. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/), [browser SDK](https://purpleume.com/docs/web-sdk/).
