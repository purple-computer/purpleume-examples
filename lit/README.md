# A `<video-room>` web component built with Lit

A custom element for a purpleUMe call that any page can use with one tag: a CMS page, a server-rendered app, or a page built with another framework.

```html
<video-room room="lobby" name="Ana" token-url="/api/token"></video-room>
```

The element, in [`src/video-room.ts`](src/video-room.ts), asks `token-url` for a connection token, joins the room, and renders a grid and a toolbar in its shadow DOM. The host page sets attributes and listens for events (`joined`, `left`, `participant-count`, `error`); it never touches the SDK. A small token server signs the tokens, so the API key secret stays on your server.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=lit&project-name=lit&repository-name=lit&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the demo page and the element into static files and `api/token.ts` runs as a function.

| File | What it does |
| --- | --- |
| [`src/video-room.ts`](src/video-room.ts) | The element: reactive properties, connects with `@purpleume/rtc`, renders tiles with `repeat`, attaches tracks in `updated`, dispatches events |
| [`index.html`](index.html), [`src/demo.ts`](src/demo.ts) | A host page that knows nothing about purpleUMe: a form sets the attributes, a log shows the events, CSS restyles the element through parts and custom properties |
| [`api/token.ts`](api/token.ts) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same token function, and the page (Vite in development, `dist/` after a build) |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built page, and the Render Blueprint |

## Run it

You need Node.js 22.18 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/lit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm run dev` starts `server/index.ts`, which runs Vite inside itself, so the page and `/api/token` share one origin with hot reload and no proxy. `npm run build` writes the page and the element to `dist/`, and `npm start` serves it as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `lit/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## The element

| Attribute | |
| --- | --- |
| `room` | The room to join. Setting it joins; changing it leaves and joins the new room |
| `name` | The display name sent to the token endpoint |
| `token-url` | Where to `POST {"room", "name"}` for `{"token"}`. Sent with the page's cookies when it is on the same site |
| `muted` | Join with the microphone muted |
| `no-camera` | Audio only: no camera, no **Camera off** button |

| Event | `detail` |
| --- | --- |
| `joined` | `{ room, identity }` |
| `left` | `{ reason }`, for example `client_initiated` or `kicked` |
| `participant-count` | `{ count }`, you included |
| `error` | `{ message, code }` |

The events bubble and are `composed`, so a listener on `document` gets them across the shadow root. `element.leave()` leaves the room and keeps the element on the page.

Restyle it from the host page with `--video-room-accent`, `--video-room-radius`, `--video-room-gap` and `--video-room-tile-bg`, and with `::part(toolbar)`, `::part(button)`, `::part(grid)`, `::part(tile)`, `::part(status)` and `::part(error)`.

## How it works

1. **Properties.** `room`, `name`, `tokenUrl` (attribute `token-url`), `muted` and `noCamera` (attribute `no-camera`) are reactive properties. In `willUpdate`, when the room, the name or the token URL changes, the element leaves the current room and joins with the new values. A counter of sessions makes a slow connect that is no longer wanted disconnect at once.
2. **The token.** The element posts the room and the name to `token-url`. This example's server makes a new identity (`guest-<uuid>`) and signs a token for the room `lit-<room>` that allows the camera and the microphone and nothing else. The element never sees the API key secret, and it has no attribute for one.
3. **Tracks.** Tiles render with `repeat`, keyed by identity, so a `<video>` stays the same element while others come and go. After Lit renders, `updated` gives each `<video>` and `<audio>` its track with `track.attach(el)` and detaches a track that was replaced.
4. **Moving the element.** A CMS layout change or a framework may take the element out of the page and put it back, which calls `disconnectedCallback` and `connectedCallback` in a row. The element waits one tick before leaving and cancels that when it is connected again, so a move does not drop the call. Removing it for good leaves the room.
5. **Reconnecting.** The token server also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token, the element sends the seat back and gets a token for the same identity.

## Before you go live

- **Who may get a token.** The element cannot know how your site signs people in, so the token endpoint is where you check: the session cookie (sent with `credentials: 'same-origin'`), an embed key, or an invite. This example's `/api/token` gives a token to anyone who asks, within the request limit; replace that and take the identity from your user id.
- **Other sites.** To use the element on pages of another origin, answer CORS on the token endpoint for those origins only, and decide how those pages prove who the visitor is.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** On Vercel the client's address comes from the platform. `server/index.ts` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **Publishing the element.** `npm run build` bundles the demo page. To ship the element on its own, build `src/video-room.ts` as a library (Vite's `build.lib`) and load it with `<script type="module">`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Waiting for token-url.` | Set the `token-url` attribute |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| The host page does not get the events | Listen on the element or on `document`; after the element is removed, listen on the element itself |
| The call drops when the page rearranges | Move the element within one task; a removal that lasts longer than a tick leaves the room |
| `Allow the camera and microphone` | Allow them for the site in the browser |

## Test

```sh
npm test
```

runs the tests of the token server (the room and name checks, the identity and grants in the token, seats, the request limit) and of the element in happy-dom with a stand-in for the SDK: it joins with a token from `token-url` and fires `joined` and `participant-count` to `document`; `no-camera` and `muted`; a move in the page keeps the call and a removal leaves; a new `room` leaves the old one; a refused token becomes an `error` event. No request goes to purpleUMe. `npm run typecheck` runs `tsc`.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
