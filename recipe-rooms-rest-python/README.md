# List and close rooms from Python

A page for your operations staff and a cleanup script, both on the rooms REST API. Rooms are not created through the API: a room starts when its first participant joins with a token for its name, and ends when the last one leaves. What your server does with the [`purpleume`](https://pypi.org/project/purpleume/) package is look at the rooms that are open now (`rooms.list_all`, `rooms.get`, `participants.list_all`) and close them (`rooms.close`), which disconnects everyone in the room at once. [`sweep.py`](sweep.py) closes rooms that have run past their time, from cron.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Listing and closing rooms costs nothing. The rooms it shows are those of your other applications in the same project: their minutes are counted in those calls. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-rooms-rest-python&project-name=recipe-rooms-rest-python&repository-name=recipe-rooms-rest-python&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-rooms-rest-python%23run-it)

The button copies this folder to your GitHub account and asks for two values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | `GET /api/rooms`, `GET /api/rooms/{name}`, `POST /api/rooms/{name}/close`, the admin check, `close_room()` and `stale_rooms()`, `GET /healthz` |
| [`sweep.py`](sweep.py) | The cleanup: rooms whose name starts with a prefix and that started too long ago; prints them, or closes them with `--apply` |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The page: open rooms, who is in one, **Close** |
| [`test_app.py`](test_app.py) | Tests of the passcode, the list, one room, closing and the sweep |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a project with calls to look at. Any of the other examples of the same project, for example [python-fastapi](../python-fastapi/), can start some.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-rooms-rest-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `ADMIN_PASSCODE` of at least 12 characters. Start the server:

   ```sh
   python app.py
   ```

4. Start a call in another example of the same project. Open http://localhost:3000, type the passcode and click **Show the rooms**: the room is listed with its participants. Click **Who is in it**, then **Close**: everyone in the call is disconnected.
5. The cleanup, first without closing anything:

   ```sh
   python sweep.py --prefix class- --older-than 120
   python sweep.py --prefix class- --older-than 120 --apply
   ```

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-rooms-rest-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `ADMIN_PASSCODE` in the service's variables, and give it a public domain. For the cleanup, add a cron service from the same folder whose start command is `python sweep.py --prefix class- --older-than 120 --apply`.

## How it works

1. **No room is created.** Your application picks a name and mints tokens for it; the first person to join starts the room. Naming rooms after your own records (`class-412-2026-12-08`) lets the list and the cleanup match rooms to records without a lookup table.
2. **The list.** `GET /api/rooms` calls `client.rooms.list_all()`, which follows the pages of `GET /v1/rooms`. Each room has its `name`, `participant_count`, `created_at` (when this session of the room started) and `moderated`. Only rooms with someone in them are there.
3. **One room.** `GET /api/rooms/{name}` calls `rooms.get(name)` and `participants.list_all(name)`. A room that ended in between answers `not_found`, passed on as 404.
4. **Closing.** `close_room()` calls `rooms.close(name)` (`DELETE /v1/rooms/{room}`) and writes a JSON line. Everyone in the room is disconnected with the reason `room_closed` and does not reconnect. The name can be used again: the next person who joins with a valid token starts a new session.
5. **The sweep.** `sweep.py` lists the rooms, keeps those whose name starts with `--prefix` and whose `created_at` is more than `--older-than` minutes ago (`stale_rooms()`), and prints them. With `--apply` it closes them through the same `close_room()`. The prefix keeps it away from rooms of other applications in the project.
6. **Who may see and close.** The page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. The `admin` dependency compares it with `ADMIN_PASSCODE` in constant time before any REST call; the API key secret never leaves the server. The SDK checks room names before sending anything, so a bad name is refused with 400.

## Before you go live

- **Warn before closing.** Closing cuts everyone off mid-sentence. A few minutes before, send a message to the room with `rooms.send_message` (the participants' tokens need the `message` grant and their page a `message` handler), and let teachers or hosts extend their slot in your application, which the sweep then respects.
- **Stop issuing tokens.** A closed name can be opened again by anyone with a valid token. Have your token endpoint refuse tokens outside the slot, and keep token lifetimes short.
- **Start and end times.** For your records, take `room.started` and `room.finished` from [webhooks](https://purpleume.com/docs/webhooks/) rather than polling the list.
- **Your sign-in.** The passcode stands in for your staff accounts. The page shows every open room of the project, so keep it to people who may see them all.
- **Personal data in names.** Room names and display names show up on the page and in the logs. Use your own ids rather than people's names.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Reload the page and type the passcode again |
| `No room is open right now.` while people are in a call | They joined with a token of another project, or the call has not connected yet |
| `Nobody is in this room now` | The room ended before you clicked |
| `sweep.py` prints nothing | No room matches the prefix and the age; check the names on the page |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a fake REST client and a made-up secret: every route refuses a missing or wrong passcode before any REST call, the list and one room, closing and logging it, 404 for a room that is not open, a bad room name refused before any request, the choice of stale rooms, and `sweep.py` with and without `--apply`. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/).
