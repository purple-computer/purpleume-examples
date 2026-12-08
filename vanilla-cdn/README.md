# A video call in one HTML file, with no build step

One HTML page that loads the purpleUMe browser SDK from a CDN, with plain JavaScript and no bundler, and one small function that hands out connection tokens. Two or more people open the page, type the same room name and see each other.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=vanilla-cdn&project-name=vanilla-cdn&repository-name=vanilla-cdn&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/index.html` is served as a static file and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The whole page: imports `@purpleume/rtc` from jsDelivr, joins the room, publishes the camera and microphone, and shows everyone in a grid |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/vanilla-cdn
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm install` installs `@purpleume/server` for the token function only. The browser SDK is not installed: the page takes it from the CDN.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `vanilla-cdn/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The SDK from a CDN.** An import map in `index.html` maps `@purpleume/rtc` to `https://cdn.jsdelivr.net/npm/@purpleume/rtc@0.1.0-beta.3/dist/index.js`. That file is the package's ES module build (`exports["."].import` in its `package.json`) and has no imports of its own, so the browser needs nothing else. The version is in the URL, so the file never changes under you.
2. **Integrity.** The import map's `integrity` entry and the `modulepreload` link carry the SHA-384 hash of that file. If the CDN served anything else, the browser would refuse to run it.
3. **The token.** On **Join**, the page posts the room and the name to `/api/token`. The function checks both, makes a new identity (`guest-<uuid>`), and signs a token for the room `cdn-<room>` that allows the camera and the microphone and nothing else. The token is signed locally with the API key secret, which stays on the server.
4. **The call.** `Room.connect(token, { getToken })` joins the room; the room starts when the first person joins and ends when the last one leaves. The page publishes the camera and the microphone, and every `trackSubscribed` event adds a video to that person's tile. `participantLeft` removes the tile.
5. **Reconnecting.** The function also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token to reconnect, the page sends the seat back and gets a token for the same identity. Without a valid seat, nobody can ask for somebody else's identity.
6. **Mute.** **Mute** and **Camera off** call `setMuted`: the track stays published and sends nothing.

## Updating the SDK

Change the version in both URLs of `index.html`, and put the new file's hash in both `integrity` attributes:

```sh
curl -s https://cdn.jsdelivr.net/npm/@purpleume/rtc@<version>/dist/index.js | openssl dgst -sha384 -binary | openssl base64 -A
```

The hash must be of the file as published on npm. To check, compare it with the hash of `dist/index.js` from `npm pack @purpleume/rtc@<version>`.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The CDN.** The page depends on jsDelivr being reachable from your users' networks. To serve the file yourself, copy `dist/index.js` from the package next to `index.html` and point the import map at it; keep the hash.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| Nothing happens on Join, and the console says `Failed to find a valid digest in the 'integrity' attribute` | The CDN file and the hash do not match. Copy the URL and the hash from this README again |
| `Failed to resolve module specifier "@purpleume/rtc"` | The browser does not support import maps. Use a current version of Chrome, Edge, Firefox or Safari |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: the room and name checks, the identity and grants in the token, seats, and the request limit. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
