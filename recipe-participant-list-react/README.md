# React recipe: live participant list

A Vite + React call with a People panel: everyone in the room with their microphone, camera, screen share and connection quality, a search box, and an activity log that says who joined and why someone left. The list comes from `useParticipants()` of [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react); only the log needs events.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-participant-list-react&project-name=recipe-participant-list-react&repository-name=recipe-participant-list-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/ParticipantList.tsx`](src/ParticipantList.tsx) | The panel: `useParticipants()`, the search, memoized rows, and the log from `participantJoined` and `participantLeft` |
| [`src/roster.ts`](src/roster.ts) | The words: on, muted or off for each source, the name, the search, a line for each reason of leaving, the connection quality |
| [`src/Call.tsx`](src/Call.tsx), [`src/App.tsx`](src/App.tsx) | The tiles, **Mute** (which keeps the track published), **Stop camera**, the join form and `RoomProvider` |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token for camera and microphone |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-participant-list-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. Click **Mute** or **Stop camera** in one window and watch the row in the other; click **Leave** and watch the log. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-participant-list-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **One source of the list.** `useParticipants()` returns everyone, you first, already including the people who were there before you. The panel and the tiles both read it; neither keeps a copy of its own.
2. **Rows that redraw only when needed.** The objects of `@purpleume/react` never change in place: a participant who joined, published, muted or whose connection changed is a new object, and everyone else keeps theirs. Each row is wrapped in `memo` and keyed by identity, so a mute redraws one row.
3. **Microphone, camera and screen.** A row reads `participant.microphone`, `camera` and `screen`: no track is "off", `muted` is "muted". **Mute** calls `setMuted` of `useMicrophone()`, so the track stays published and the others see "muted", not "off". **Stop camera** unpublishes, so the others see "off".
4. **Connection quality.** `participant.connectionQuality` is `excellent`, `good`, `poor` or `lost`, shown as a dot with words for screen readers.
5. **The log.** `useRoomEvent('participantJoined', ...)` adds "joined" (it fires only for people who come after you). `useRoomEvent('participantLeft', ...)` adds a line from its `reason`: `left`, `kicked`, `banned`, `moderation`, `timeout`, `replaced`, `reconnect`, and a default for reasons a newer server may add.
6. **Search.** The filter runs over the names on every render; for a meeting-sized room that costs nothing.
7. **Reconnecting.** While `useRoom().state` is `reconnecting` the panel is greyed out. When the connection is back, the SDK has caught up with the room and the list shows who is there now.

## Before you go live

- **Names and roles from your data.** Put your user id in the token as the identity and look up names, pictures and roles in your own data, or put a display name in the token's `name` as here. A name in the token is fixed until the person joins again.
- **Large rooms.** For a hundred people, virtualise the list and keep the search, so the page draws only the rows on screen.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| Someone's row says **Mic off** | They have not allowed the microphone, or it failed to start on their side |
| No "joined" line for people who were already there | `participantJoined` fires only for people who come after you; the list still shows them |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (camera and microphone without messages, seats, the request limit), of the wording (source states, names, the search, every reason of leaving, the log size) and of the panel (the count, you marked, mic, camera and screen per row, the quality dot, search, the log, the reconnecting state, names as text). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [Web SDK events](https://purpleume.com/docs/web-sdk/).
