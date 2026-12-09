# A `<whep-player>` web component for any page

One JavaScript module that registers a `<whep-player>` custom element. It plays a purpleUMe room over WHEP with the browser's own `RTCPeerConnection` and `fetch`, inside its own shadow root, so it works in plain HTML, WordPress, Webflow or any framework: one script tag and one HTML tag. A small token function decides which room it shows and gives every viewer a token that can watch and nothing else.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Every player is a participant and is billed like one. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=whep-web-component&project-name=whep-web-component&repository-name=whep-web-component&env=PURPLEUME_API_SECRET,HOST_PASSCODE,ROOM&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20passcode%20for%20the%20camera%20page%20and%20the%20room%20to%20show&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for the API key secret, a passcode for the camera page and the room name. On Vercel, `public/` is served as static files and `api/*.js` run as functions.

| File | What it does |
| --- | --- |
| [`public/whep-player.js`](public/whep-player.js) | The element: attributes, shadow root, the WHEP `POST` and `DELETE`, status, events and reconnecting. No SDK |
| [`api/viewer-token.js`](api/viewer-token.js) | `GET /api/viewer-token`: a watch-only token for the room in `ROOM`, a new identity per viewer, allowed origins, a limit per IP address |
| [`api/camera-token.js`](api/camera-token.js) | `POST /api/camera-token`: a token that publishes a camera and a microphone, for the host passcode only |
| [`public/index.html`](public/index.html) | The demo page: the tag, a Stop/Play button and the element's events |
| [`public/camera.html`](public/camera.html) | Publishes a camera into the room with `@purpleume/rtc` from a CDN, so that there is something to watch |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same functions, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`vercel.json`](vercel.json) | The container of `server.mjs`, the Render Blueprint, and the header that lets other sites load the module |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/whep-web-component
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `HOST_PASSCODE` of 12 characters or more, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000. The player connects and waits (yellow outline, status `waiting`).
5. Open http://localhost:3000/camera.html in another tab, type the host passcode and click **Start camera**. Within a second the player shows the camera (green outline, status `live`). If the browser blocked sound, the player shows **Play sound**; use headphones, or the tabs will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `whep-web-component/render.yaml`. Render asks for the secret, the passcode and `ALLOWED_ORIGINS`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On another site

Put these two lines on any page, with the address of your deployment:

```html
<script type="module" src="https://your-app.example/whep-player.js"></script>
<whep-player token-url="https://your-app.example/api/viewer-token" muted></whep-player>
```

and add the site's origin (for example `https://www.example.com`) to `ALLOWED_ORIGINS`. In WordPress, use a Custom HTML block.

## The element

| Attribute | Meaning |
| --- | --- |
| `token-url` | Required. A URL that answers `GET` with `{"token": "..."}`. The element asks it before every connection |
| `endpoint` | The WHEP endpoint of the token's region. Default `https://global.rtc.purpleume.com/whep` |
| `identity` | Play only this participant (WHEP `?identity=`) |
| `source` | `camera`, `screen` and/or `microphone`, separated by spaces (WHEP `?source=`) |
| `muted` | Start without sound |
| `status` | Set by the element: `connecting`, `waiting` (connected, nothing to show), `live` or `offline` |

Events: `live`, `offline` (`detail.reason`), `error` (`detail.status`, `detail.message`) and `session-ended` (`detail.status` of the `DELETE`). Methods: `stop()` and `start()`. CSS parts: `video`, `overlay` and `button`, for example `whep-player::part(button) { background: #3f3a8f; }`.

## How it works

1. **The token.** The element fetches `token-url`. `api/viewer-token.js` signs a token for the room in `ROOM` with a new identity (`viewer-<random>`), `ttl: 120` and `grants: { publish: false, subscribe: true, sources: [], message: false }`. WHEP allows one session per identity, so every viewer gets its own. The page cannot choose the room.
2. **The offer.** The element creates an `RTCPeerConnection` with one video and one audio transceiver, both `recvonly`, and waits until the browser has gathered its ICE candidates.
3. **WHEP.** It posts the SDP offer to the endpoint with `Content-Type: application/sdp` and `Authorization: Bearer <token>`. The answer is `201 Created`, with the SDP answer as the body and the session's URL in `Location`.
4. **Status.** When the connection is up, the element counts decoded frames every 2 seconds: frames coming in is `live`, none is `waiting`. When the camera stops and comes back, the same session picks it up again without a new offer.
5. **Sound.** The element first plays with sound. If the browser refuses, it plays muted and shows **Play sound** over the video.
6. **Stopping.** `stop()`, or taking the element off the page, sends `DELETE` to the `Location` URL (no token needed) and closes the connection after the answer, so that billing for this viewer stops at once.
7. **Reconnecting.** If the connection fails or a request does not go through, the element starts over with a new token after 1, 2, 4 ... up to 30 seconds. After `401` or `403` it stops and fires `error`, because trying again does not help.
8. **Other sites.** A page on another origin may get a token only if its origin is in `ALLOWED_ORIGINS`. A refused page gets a readable `403`, so the player stops instead of retrying.

## Before you go live

- **Who may watch.** `/api/viewer-token` gives a token to anyone who can load a page that is allowed to embed the player, within the request limit. That is right for a public stream. For a paid or private one, check a session cookie or a ticket in `api/viewer-token.js` before minting. The element sends cookies only to a token URL on the same site.
- **The camera page.** `HOST_PASSCODE` stands in for your sign-in. In production your stage may publish with OBS over WHIP or with any SDK; then delete `camera.html` and `api/camera-token.js`.
- **Every player is a participant.** It is counted against the room limit of the plan (Free 10, Pro 25, Business 100), billed in participant minutes, and others in the room see it join. For an audience larger than the room limit, convert the room to HLS on your server ([webrtc-to-hls](https://purpleume.com/examples/webrtc-to-hls/)).
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **Moderation.** When moderation flags a camera and the action is `blur`, a WHEP player gets no video from it until the flag is cleared; audio continues. The status turns to `waiting` meanwhile.
- **HTTPS.** Pages on `https://` must load the module and the token URL over `https://` too.

## If it does not work

| What you see | What to do |
| --- | --- |
| Status `waiting` and nothing plays | Nobody publishes in the room `ROOM` of this project. Start the camera page, with the same API key and room |
| `error` with `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `error` 403 `this site may not embed the player` | Add the page's origin, exactly as the browser sends it (`https://www.example.com`, no path), to `ALLOWED_ORIGINS` |
| `error` 401 `unauthorized: ...` | Check that the secret is complete and that the key has not been revoked |
| `too many requests, slow down` | Wait a minute; each IP address gets 20 viewer tokens a minute |
| The camera page says `wrong passcode` or `Set ... HOST_PASSCODE` | Set `HOST_PASSCODE` (12 characters or more) and type it exactly |
| The module does not load on another site | The server must send `Access-Control-Allow-Origin` for `whep-player.js` (`server.mjs` and `vercel.json` do) |
| Status keeps going to `offline` and back | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token functions (the room, the identities, the grants, allowed origins, the passcode and the request limits), of the parts of `whep-player.js` that need no browser (the WHEP URL, the reconnect delays, which errors are final), and of `server.mjs`. No request goes to purpleUMe.

More: [WHEP](https://purpleume.com/docs/whep/), [server SDKs](https://purpleume.com/docs/server-sdks/), [rooms and tokens](https://purpleume.com/docs/concepts/).
