# Reconnection in a plain JavaScript video call

Wi-Fi drops, laptops sleep, phones switch networks. The browser SDK reconnects by itself; this page shows what is happening while it does: a banner with the attempt number, the video dimmed, a short line when the call is back, and an end screen with the right next step when it is over for good. The token function hands out two-minute tokens, and `getToken` fetches a new one for the same person whenever a reconnect needs it. One HTML page with the browser SDK from a CDN, and a small token function.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reconnection-vanilla&project-name=recipe-reconnection-vanilla&repository-name=recipe-reconnection-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/connection.js`](public/connection.js) | The words: the banner for each attempt, the line after `reconnected`, and an end screen per `disconnected` reason |
| [`public/index.html`](public/index.html) | The page: joins with `getToken`, shows the banner and the end screen, keeps video tiles by track id, and offers **Rejoin** |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, signs a two-minute token, and brings a reconnecting page back as the same identity |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reconnection-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Turn off Wi-Fi for ten seconds, or in one window open the developer tools and set the network to **Offline**, then back. Use headphones or mute the speakers, or the two windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-reconnection-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **A short token and `getToken`.** The token is valid for two minutes, which is enough to join. A token is checked when someone joins, and a reconnect is a join: once the first token has expired, the SDK calls `getToken`, passed to `Room.connect(token, { getToken })`, and uses what it returns.
2. **The same person.** `getToken` posts the room and a "seat" to `/api/token`. The seat came with the first token: the identity and an HMAC of it and the room, which only the server can make. The server answers with a token for that identity, so the others do not see someone new join. Without a valid seat, nobody can ask for somebody else's identity.
3. **While the SDK retries.** `reconnecting` fires once per attempt with `attempt` and `delayMs`. The page shows a banner, "Connection lost. Reconnecting, attempt 2 (after 480 ms)...", and dims the video. The SDK first tries to resume the session (the server keeps it for 60 seconds), with backoff from 300 ms up to 5 s between attempts. The `reconnect` option in `index.html` writes these defaults out to show where to tune them.
4. **Back.** `reconnected` fires with `resumed`. `true`: the same session, participant and track ids unchanged; the others saw nothing. `false`: the SDK joined again as a new session; it republished your camera and microphone, the track ids changed, and the others saw you leave and come back.
5. **Tiles by track id.** Remote video elements are kept in a `Map` from track id. After a new session, `trackUnsubscribed` takes the old elements away and `trackSubscribed` brings new ones, so no frozen picture stays behind. Tiles of people who left during the gap are removed on `reconnected`.
6. **When it is over.** `disconnected` fires once with a `reason`. `endScreen` in `connection.js` picks the words: `reconnect_failed` offers **Rejoin** and the network test, `unauthorized` asks to sign in again, `kicked`, `room_closed` and `replaced` explain and offer no Rejoin. **Rejoin** calls `Room.connect` again: a room object is single-use once disconnected.
7. **Publishing apart from joining.** The camera and microphone are published after `Room.connect` in a separate `try`. A drop while they are being published shows a line instead of ending a call that the SDK can still bring back.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id. Then `getToken` can rely on the session and the seat is not needed.
- **Make `getToken` cheap.** In a long call it runs after every reconnect that comes after the token's expiry. Keep the endpoint fast and do not count it against a strict per-user limit.
- **Silent drops take time.** A connection that is closed is noticed at once. A connection that goes quiet, as when the network disappears without closing anything, is noticed when the server stops answering; in our tests with the browser set to offline, about half a minute.
- **How long to keep trying.** By default the SDK makes 10 attempts and, if they fail, keeps trying until about two minutes after the drop, so a longer outage still comes back as a new session. Set `reconnect: { maxAttempts }` to give up sooner, or `reconnect: false` to handle it yourself.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| "Your access to this call has ended" | The server refused the token (`unauthorized`): the API key was revoked, or `getToken` returned a token for another room or identity. Check the server's log |
| `getToken failed` in the console during a drop | The page could not reach your token endpoint while offline. The SDK tries again on the next attempt |
| `seat: not for this room` | The page asked for a token for another room with its seat. Reload the page and join again |
| The banner does not appear when the network goes away | Wait: a quiet connection is noticed after a while. Closing the network adapter is noticed sooner |
| "The connection could not be restored" | Every attempt failed. Check the network and run the [network test](https://purpleume.com/network-test/), then **Rejoin** |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
npm test
```

runs the tests of the token function (room and name checks, the two-minute lifetime, seats, the request limit) and of the words (the banner, resumed or not, Rejoin only where joining again can work). No request goes to purpleUMe.

More: [reconnection and tokens](https://purpleume.com/docs/reconnection/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
