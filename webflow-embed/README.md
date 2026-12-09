# A video room in Webflow, Framer or STUDIO

A video room inside a page made with a site builder. The site editor pastes one snippet into an embed block; the snippet loads `embed.js` from a small token host you deploy once on Vercel or Render. The script draws a name and passcode form, asks the token function for a connection token, and joins the purpleUMe room with the browser SDK. The API key secret stays on the token host.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=webflow-embed&project-name=webflow-embed&repository-name=webflow-embed&env=PURPLEUME_API_SECRET,ROOM_PASSCODE,ALLOWED_ORIGINS&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20passcode%20for%20visitors%20(12%20characters%20or%20more)%20and%20your%20site's%20addresses%2C%20comma%20separated&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for three values. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/embed.js`](public/embed.js) | The script the snippet loads: finds `[data-purpleume-room]`, draws the form in a shadow root, joins with `@purpleume/rtc` from jsDelivr and shows everyone in a grid |
| [`api/token.js`](api/token.js) | `OPTIONS` and `POST /api/token`: answers only your site's origins (CORS), checks the passcode, the room and the name, limits requests per IP address and signs a token with `@purpleume/server` |
| [`public/room.html`](public/room.html) | The iframe version, for builders whose embeds do not run scripts |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`vercel.json`](vercel.json) | Lets other origins load `embed.js` as a module (`Access-Control-Allow-Origin: *` on that one file) |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webflow-embed
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of 12 characters or more, and `ALLOWED_ORIGINS`. Then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/room.html?room=lobby in a normal window and in a private window, type a name and the passcode in each and click **Join** in both. Use headphones, or the two windows will feed back. This is the iframe version, served from the token host itself, so it needs no entry in `ALLOWED_ORIGINS`.

To try the snippet itself on your computer, save it in an HTML file, serve that file from another port (for example `npx serve -l 5000`), and add `http://localhost:5000` to `ALLOWED_ORIGINS`.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webflow-embed/render.yaml`. Render asks for the three values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## Put it on your site

Deploy the token host first, then paste this snippet. Replace `YOUR-TOKEN-HOST` with its address (for example `webflow-embed.vercel.app`) and `lobby` with the room name (3 to 40 lowercase letters, digits or dashes):

```html
<link rel="modulepreload" crossorigin href="https://cdn.jsdelivr.net/npm/@purpleume/rtc@0.1.0-beta.4/dist/index.js" integrity="sha384-iUj7iGne1+59zrch1QfygPqfFI6rhvPur6XgSIjxeWrcfCBFVBhsT8YRj7+oiR/8">
<div data-purpleume-room="lobby"></div>
<script type="module" src="https://YOUR-TOKEN-HOST/embed.js"></script>
```

- **Webflow.** Drag an **Embed** element (Add panel > Components > Code Embed) where the room should be, paste the snippet and save. Custom code runs only on the published site, on a plan that allows it.
- **Framer.** Insert an **Embed** component, choose **HTML** and paste the snippet. Give the component a height (the room grows as people join; 560 px fits two tiles).
- **STUDIO.** Add an **Embed** box (埋め込み) and paste the snippet.

Add every address the page is published on to `ALLOWED_ORIGINS`: your custom domain and the builder's staging domain (`https://<site>.webflow.io`, `https://<site>.framer.website`, the STUDIO preview address), each as `https://host` without a path. Then publish and open the live page.

### The iframe version

If the builder or your plan strips scripts from embeds, embed the page of the token host instead:

```html
<iframe src="https://YOUR-TOKEN-HOST/room.html?room=lobby"
        allow="camera; microphone; autoplay"
        style="width:100%;height:560px;border:0"></iframe>
```

`allow` is required: without it the browser refuses the camera inside the frame. The page inside the frame is on the token host's origin, so it needs no entry in `ALLOWED_ORIGINS`.

## How it works

1. **One script tag.** `embed.js` is an ES module served from the token host with `Access-Control-Allow-Origin: *`, which a module loaded from another origin needs. It finds every element with `data-purpleume-room`, attaches a shadow root, and draws the form and the grid inside it, so the site's CSS and the widget's CSS do not mix. A `MutationObserver` also catches embeds that the builder inserts after the page has loaded.
2. **The SDK from a CDN.** `embed.js` imports `@purpleume/rtc` from `https://cdn.jsdelivr.net/npm/@purpleume/rtc@0.1.0-beta.4/dist/index.js`. The snippet's `modulepreload` link carries the SHA-384 hash of that file: the browser fetches it once, checks the hash, and refuses to run anything else.
3. **CORS.** The page posts JSON to `/api/token` on another origin, so the browser sends a preflight `OPTIONS` first. The function answers it with CORS headers only for the origins in `ALLOWED_ORIGINS` (and the token host's own origin, for `room.html`), and refuses the `POST` from any other origin with 403.
4. **The access rule.** The function compares the passcode with `ROOM_PASSCODE` in constant time, checks the room and the name, and counts requests per IP address (10 a minute). Then it makes a new identity (`guest-<uuid>`) and signs a token for that room that allows the camera and the microphone and nothing else. The token is signed locally with the API key secret.
5. **The call.** `Room.connect(token, { getToken })` joins the room; the room starts when the first visitor joins and ends when the last one leaves. The script publishes the camera and the microphone, and every `trackSubscribed` adds a video to that person's tile. `participantLeft` removes the tile.
6. **Reconnecting.** The first answer carries a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token to reconnect, the script sends the seat instead of the passcode, which it has already cleared from the form, and gets a token for the same identity.
7. **Sound.** Embedded pages often may not play sound before the visitor clicks. On `playbackBlocked` the script shows **Play sound**, which calls `room.resumePlayback()`.

## Before you go live

- **The passcode is a placeholder.** Everyone who knows `ROOM_PASSCODE` can enter any room name the snippet uses. For members-only rooms, have your membership system (Webflow Memberships, Memberstack, Outseta, your own) issue a signed link or member token, send it in the request instead of the passcode, and check it in `api/token.js`. Take the identity from the member id instead of making a new one.
- **CORS is not access control.** It stops other web pages from reading the answer in a browser, not a script that sends its own `Origin` header. The passcode (or your member check) and the request limit are what stand between the function and strangers.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **Content Security Policy.** If your site sends a CSP, allow `cdn.jsdelivr.net` and the token host in `script-src`, the token host in `connect-src`, and `*.purpleume.com` (`https:` and `wss:`) in `connect-src`.
- **Updating the SDK.** Change the version in `embed.js`, `room.html` and the snippet together, with the new file's hash: `curl -s <url> | openssl dgst -sha384 -binary | openssl base64 -A`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| Nothing appears where the snippet is | Open the published site, not the editor or the preview: builders do not run custom code there. Check that the plan allows custom code |
| `Failed to fetch` after **Join**, and the console says `blocked by CORS policy` | Add the page's origin, exactly as the address bar shows it, to `ALLOWED_ORIGINS` and redeploy |
| The console says `Failed to find a valid digest in the 'integrity' attribute` | The CDN file and the hash do not match. Copy the snippet from this README again |
| `wrong passcode` | Type `ROOM_PASSCODE` exactly |
| `Set PURPLEUME_API_SECRET and ROOM_PASSCODE on the server` | Set both on the token host (the passcode needs 12 characters or more) and redeploy |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change `data-purpleume-room` in the snippet |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` in the iframe version | Add `allow="camera; microphone; autoplay"` to the iframe |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: CORS for allowed and other origins and the preflight, the passcode, the room and name checks, the identity and grants in the token, seats, the request limit and the missing settings. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
