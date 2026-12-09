# Set the resolution of each room with maxResolution

A support line needs audio only, a stand-up is fine at 720p, a design review wants 1080p. With purpleUMe the ceiling of a room, and with it the price of its minutes, is the `maxResolution` in its connection tokens. Here the room's type lives with the room, a small Node.js function turns it into `audio`, `720p` or `1080p`, and every token of that room carries the same value. The page reads the room's class after joining: an audio room gets a voice layout and no camera.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta at 720p, or about 3,330 hours in audio rooms** (video not moderated), and the free allowance alone half of that after it. 1080p minutes, on the Business plan and above, are billed at twice the 720p rate. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-max-resolution&project-name=recipe-max-resolution&repository-name=recipe-max-resolution&env=PURPLEUME_API_SECRET,PLAN_MAX_RESOLUTION&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20the%20highest%20resolution%20of%20your%20plan%3A%20720p%2C%201080p%20(Business)%20or%202160p%20(Enterprise)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the highest resolution your plan allows (`720p` on Free and Pro). On Vercel, `public/index.html` is a static file and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`lib/rooms.js`](lib/rooms.js) | The rooms and their type (`voice`, `standard`, `high`), the type's resolution, and `resolutionFor()`, which lowers it to `PLAN_MAX_RESOLUTION` |
| [`api/token.js`](api/token.js) | `POST /api/token`: a token with the room's `maxResolution`; in an audio room its sources list the microphone alone |
| [`api/rooms.js`](api/rooms.js) | `GET /api/rooms`: the list for the page, with each room's resolution |
| [`lib/seat.js`](lib/seat.js) | The "seat": the identity with an HMAC, so a reconnect gets a token for the same participant |
| [`public/index.html`](public/index.html) | The page: reads `room.limits.maxResolution`, draws a voice layout for audio rooms, captures at the room's class, and shows what is sent |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-max-resolution
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`. Leave `PLAN_MAX_RESOLUTION=720p` unless your project is on Business (`1080p`) or Enterprise (`2160p`). Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows and join **Team stand-up** in both: "Video up to 720p", and after a few seconds the size and bitrate being sent. Use headphones or mute the speakers, or the two windows will feed back.
5. Leave, and join **Support line** in both: "Voice room: audio only", a name tile per person and no camera. **Design review** is 1080p on Business and above, and 720p otherwise.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-max-resolution`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `PLAN_MAX_RESOLUTION` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **The room decides.** [`lib/rooms.js`](lib/rooms.js) gives each room a type, and `RESOLUTION_OF_TYPE` maps it: `voice` to `audio`, `standard` to `720p`, `high` to `1080p`. `/api/token` looks the room up and refuses a name that is not in the list; a `maxResolution` in the request is ignored, so nobody can ask for a more expensive room.
2. **The plan.** `resolutionFor()` lowers the type's value to `PLAN_MAX_RESOLUTION`. A token above the project's plan is refused when someone joins (`plan_resolution_limit`): 1080p needs Business and 2160p Enterprise. On Free or Pro the design review then runs at 720p instead of failing for everyone.
3. **The token.** `new AccessToken({ apiSecret }).mint(...)` signs locally with `maxResolution` and the grants. In an audio room the token's `sources` list only the microphone, so a page that tries the camera there gets `forbidden` as well.
4. **One value per room.** The first participant who opens a room fixes its `maxResolution`; while it is open, a token with another value is refused (`room_resolution_mismatch`). Reading the value from the room record for every token, reconnects included, keeps them all the same.
5. **The page.** After `Room.connect`, `room.limits.maxResolution` is the room's class as the server set it. For `audio` the page publishes the microphone only and shows a name tile per person. Otherwise it captures at the class (1280x720 for 720p, 1920x1080 for 1080p) and every three seconds shows the capture size and `room.getStats().bitrateUp`. Senders publish several layers up to the ceiling, and each viewer receives what its connection allows.

## Before you go live

- **Your rooms table.** Replace the list in `lib/rooms.js` with a column of your rooms, set when the room is booked. Check in `api/token.js` that the signed-in user may enter that room.
- **Changing a room's type.** A new type applies to the next session of the room. People already in it keep the old class; when everyone has left, the next token opens it with the new one. Change types between sessions, or close the room with `rooms.close` and let people join again.
- **Upgrading the plan.** When the project moves to Business, set `PLAN_MAX_RESOLUTION=1080p`. Rooms open at that moment keep 720p until they end.
- **Weak uplinks.** A sender on a weak connection may not reach 1080p at all. The quality line on screen saves support tickets.
- **The request limits.** The limits are counted in memory. On Vercel each instance counts for itself; add your platform's rate limiting or a shared store.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set PLAN_MAX_RESOLUTION ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `This room asks for a resolution above the project's plan` | `PLAN_MAX_RESOLUTION` is higher than the plan of the project: set `720p` on Free and Pro |
| `This room is already open with another resolution` | Someone joined with a token from before a change of type or plan. Join again when the room has ended |
| `room: not one of the rooms` | Only the rooms in `lib/rooms.js` get a token |
| The status says 1280x720 in a 1080p room | The camera does not deliver 1080p, or the browser chose less |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions: a voice room's token carries `audio` and the microphone alone, a standard room `720p`, a high room `720p` unless `PLAN_MAX_RESOLUTION=1080p`, a value in the request is ignored, every token of a room and its reconnects carry the same value, unknown room names are refused, and a wrong `PLAN_MAX_RESOLUTION` answers 500. No request goes to purpleUMe.

More: [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [simulcast](https://purpleume.com/docs/simulcast/), [browser SDK](https://purpleume.com/docs/web-sdk/).
