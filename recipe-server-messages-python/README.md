# Send messages to a room from Python

A host page that posts notices into a call, from a FastAPI server. `send_notice()` in [`app.py`](app.py) calls `rooms.send_message(room, payload, topic="notice", to=[...])` of the [`purpleume`](https://pypi.org/project/purpleume/) package: the message goes to everyone in the room, or only to the identities you name, and your server does not join the call. [`notify.py`](notify.py) sends the same message from a script, a cron job or a queue worker. A join page shows the notices as they arrive.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Sending messages costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-server-messages-python&project-name=recipe-server-messages-python&repository-name=recipe-server-messages-python&env=PURPLEUME_API_SECRET,HOST_PASSCODE,ROOM_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20host%20passcode%20and%20a%20room%20passcode%2C%20each%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-server-messages-python%23run-it)

The button copies this folder to your GitHub account and asks for three values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | `send_notice()`, `POST /api/rooms/{room}/messages` and `GET /api/rooms/{room}/participants` for the host, `POST /api/token` for the join page, `GET /healthz` |
| [`notify.py`](notify.py) | The same message from the command line: `python notify.py demo "The quiz starts in five minutes"` |
| [`public/host.html`](public/host.html), [`public/host.js`](public/host.js) | The host page: a notice, and **Send to** everyone or one person in the room |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The join page: a call with `@purpleume/rtc` that lists the notices from the server |
| [`test_app.py`](test_app.py) | Tests of the passcodes, the message sent, the checks and the script |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-server-messages-python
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
5. Open http://localhost:3000/host.html, type the host passcode and click **Open the room**. Type a notice and click **Send**: it appears in both windows. Choose one person in **Send to** and send again: only that window shows it, marked "Only to you".
6. From a terminal in the same folder, with the virtual environment active:

   ```sh
   python notify.py demo "Your report is ready" --to ann
   ```

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-server-messages-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `ROOM_PASSCODE` in the service's variables, and give it a public domain. The image contains `notify.py` too, so a Railway cron service from the same image can run `python notify.py ...`.

## How it works

1. **One function sends.** `send_notice(room, text, to=..., actor=...)` puts `{"text": ..., "private": ...}` into a JSON string and calls `client.rooms.send_message(room, payload, topic="notice", to=to or None)`, which is `POST /v1/rooms/{room}/messages`. Then it writes one JSON line with the room, the recipients and who sent it.
2. **Who may send.** The host page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. The `host` dependency compares it with `HOST_PASSCODE` in constant time before the route runs; the API key secret never leaves the server. The routes are plain `def` functions, so FastAPI runs the blocking SDK call in its thread pool.
3. **Everyone or a few.** Without `to` the message goes to everyone in the room who connected with messages on. With `to` (1 to 16 identities) only those people get it; the others never see it. Identities that are not in the room are skipped.
4. **When nobody is there.** The API answers `not_found` when the room is not open, or when none of the identities in `to` is in it. The route answers 404 with "Nobody to send to". The message is not stored: someone who joins later does not get it.
5. **What the clients do.** The join page connects with `Room.connect(token, { getToken, messages: true })`; without `messages: true` nothing arrives. Its `message` handler keeps messages with the topic `notice` and **without `from`**: only your server sends without a sender, while a participant could send any topic. It parses the payload and shows it as text, never as HTML.
6. **The tokens.** `POST /api/token` checks `ROOM_PASSCODE` and mints a 10-minute token with the grant `message: False`: the participants receive messages but cannot send any, so every notice on the page comes from your server.
7. **From a script.** `notify.py` makes the same call with its own `Client`. A Celery, RQ or arq job that finishes a long task for a room can do the same, so the request that started the task does not wait for it.

## Before you go live

- **Your sign-in.** The two passcodes stand in for your accounts. Load the signed-in user in the `host` dependency and check that they host this room before calling `send_notice()`, and take identities from your user ids in `/api/token`.
- **Latecomers.** A message reaches only the people in the room at that moment. Keep the current notice or question in your database too, and let the page fetch it from your API when it joins or reconnects.
- **A record of what was sent.** Insert a row where `audit()` prints a line, with the room, the recipients, the text and who sent it.
- **Duplicates.** After a `503` or a network error the message may have been delivered, and the SDK does not send it again. If a duplicate would hurt (a score, a payment result), put an id in the payload and let the clients skip ids they have shown.
- **Limits.** A payload is at most 4,096 bytes of UTF-8, and a room takes about 100 messages a second, counted together with your server's. For a file, put it in your own storage and send the link.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set HOST_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Type the host passcode on the host page and the room passcode on the join page |
| `Nobody to send to: the room is empty, or they left` | Join the room first, with the same room name. The person chosen in **Send to** may have left |
| `Nobody is in demo right now.` while people are in a call | They joined another room name, or with a token of another project |
| The host page says "Sent" but nothing appears | The page must connect with `messages: true` and listen for the topic `notice`. Messages connect a moment after the call; send again |
| `invalid_request` | An identity in **Send to** is not a valid identity, or the text is too long |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `rate_limited` | Too many messages in a short time; wait and send again |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a fake REST client and a made-up secret: the host routes refuse a missing or wrong passcode before any REST call, a notice to everyone and to one person is passed on with the topic `notice` and the right `to`, empty or long text and more than 16 recipients are refused, a room nobody is in answers 404, the SDK refuses a malformed identity before any request, the token cannot send messages, and `notify.py` sends the same message. No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/).
