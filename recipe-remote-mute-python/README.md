# Mute a participant's track from Python

A moderator page that mutes one microphone or one camera in a call, from a FastAPI server. `mute_track()` in [`app.py`](app.py) calls `participants.mute(room, identity, muted=True, sources=[source])` of the [`purpleume`](https://pypi.org/project/purpleume/) package. The mute holds for that person and that source until the room closes, even if they publish again or rejoin, and only the server can lift it, so the page has an **Unmute** button as well. The speaker's page tells them a moderator muted them. A join page is there so you can try it.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Muting costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-remote-mute-python&project-name=recipe-remote-mute-python&repository-name=recipe-remote-mute-python&env=PURPLEUME_API_SECRET,HOST_PASSCODE,ROOM_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20moderator%20passcode%20and%20a%20room%20passcode%2C%20each%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-remote-mute-python%23run-it)

The button copies this folder to your GitHub account and asks for three values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | `mute_track()`, `POST /api/rooms/{room}/mute` and `GET /api/rooms/{room}/participants` for the moderator, `POST /api/token` for the join page, `GET /healthz` |
| [`public/moderator.html`](public/moderator.html), [`public/moderator.js`](public/moderator.js) | The moderator page: every track in the room, with **Mute** or **Unmute** |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The join page: a call with `@purpleume/rtc`, a note when a moderator mutes you, your own mute button |
| [`test_app.py`](test_app.py) | Tests of the passcodes, mute and unmute, the track list and the token |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-remote-mute-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, and choose a `HOST_PASSCODE` (for the moderator) and a `ROOM_PASSCODE` of at least 12 characters each. Start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000 in two windows and join the room `demo` in both, with different names and the room passcode. Use headphones or mute the speakers, or the two windows will feed back.
5. Open http://localhost:3000/moderator.html, type the moderator passcode and click **Show the tracks in the room**. Click **Mute** on one person's microphone: their window says a moderator muted it, and **Unmute my microphone** there is refused. Leave and join again with the same name: the microphone is still muted. Click **Unmute** on the moderator page to give it back.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-remote-mute-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `ROOM_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **The mute.** `mute_track(room, identity, source, muted=...)` calls `client.participants.mute(room, identity, muted=muted, sources=[source])`, which is `POST /v1/rooms/{room}/participants/{identity}/mute`, and writes one JSON line with the moderator, the person and the source. Muting one source leaves the others alone: a moderator can cut a camera and keep the voice.
2. **How long it holds.** The server stops forwarding that track to everyone. The mute is kept for the identity and the source while the room is open: a track the person publishes again starts muted, and so does the next session of the same identity in the room. It ends when the room closes, or when the server sends `muted=False`, which is what **Unmute** does.
3. **Who may mute.** The moderator page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. The `moderator` dependency compares it with `HOST_PASSCODE` in constant time before the route runs; the API key secret never leaves the server.
4. **The track list.** `GET /api/rooms/{room}/participants` calls `participants.list_all(room)` and returns each person's tracks with their source and `muted`. The page asks every 3 seconds. In our tests a server mute appeared in the list after 2 to 3 seconds, and a mute the speaker set themselves did not appear in it.
5. **What the speaker sees.** On the speaker's page, `trackMuted` fires for their own publication with `mutedByServer` true, and the page says "A moderator muted your microphone". While the server holds the mute, `setMuted('microphone', false)` rejects with `forbidden`, and the page says so. The others get `trackMuted` for that person's track, muted and later unmuted.
6. **The join page.** `POST /api/token` checks `ROOM_PASSCODE` and mints a token for the room typed on the page. The identity is made from the name, so rejoining with the same name keeps the mute. In your application the identity is your user id.

## Before you go live

- **Your sign-in.** The passcodes stand in for your accounts. Load the signed-in user in the `moderator` dependency and check their moderator role for this room.
- **Speakers and listeners.** For a stage where only invited people may talk, give the audience tokens with `publish` set to false, and give someone a new token with `publish` allowed when you bring them on stage. A mute is for a speaker who should stop for now.
- **A record of mutes.** Insert a row with the moderator, the person, the source and the time where `audit()` prints a line, to review a session later.
- **A live console.** The page polls the REST API. To show joins and new tracks without waiting, receive `participant.joined`, `participant.left` and `track.published` [webhooks](https://purpleume.com/docs/webhooks/) and push them to open consoles.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set HOST_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Type the moderator passcode on the moderator page and the room passcode on the join page |
| `Nobody is in demo right now.` while people are in a call | They joined another room name, or with a token of another project |
| The list still says `on` just after **Mute** | The list catches up within a few seconds; the speaker's page shows the mute at once |
| `Not in the room any more` | The person left before you clicked |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait on the join page | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a fake REST client and a made-up secret: the moderator routes refuse a missing or wrong passcode before any REST call, mute and unmute send one source and are logged, an unknown source is refused, a person who left answers 404, the track list, and the token. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/).
