# Handle browser autoplay blocking in a call

Browsers refuse to play sound until the visitor has interacted with the page. Someone who opens a link that drops them straight into a call sees the video and hears nothing. This page catches the SDK's `playbackBlocked` event, shows one large **Click to hear the call** banner, and resumes every blocked element from that click. The normal **Join** button avoids the block altogether, and remote videos are attached muted so the pictures show before any click. One HTML page with the browser SDK from a CDN, a small module for the link and the banner text, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-autoplay-unlock&project-name=recipe-autoplay-unlock&repository-name=recipe-autoplay-unlock&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: the Join button, the link that joins on load, `renderBanner()` and the click that calls `room.resumePlayback()` |
| [`public/unlock.js`](public/unlock.js) | `autoJoinFrom()` reads the link (`?room=...&name=...&join=auto&watch=1`) and `bannerText()` words the banner |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-autoplay-unlock
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type a name and click **Join**. Copy the link shown under the form and open it in a private window (or in Safari): it joins without a click and only watches. If the browser blocks the sound, the banner appears at the bottom; click it and the sound starts. Use headphones.

Whether the banner appears depends on the browser. Chrome lets a site you use often play sound; Safari lets a page that captures the camera or microphone play the call and otherwise waits for a tap. The page is written for the block rather than for one rule.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-autoplay-unlock/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Join from a click where you can.** `Room.connect` runs from the **Join** button's submit handler. That click is the interaction browsers want, so the audio that arrives afterwards plays and most visitors never see the banner.
2. **A link that joins on load.** `autoJoinFrom(location.search)` accepts `?room=lobby&name=Ana&join=auto`, and `&watch=1` for joining without the camera and microphone, the way a kiosk, a big screen or a viewer link works. The link carries only the room and a name, never a token: the page asks `/api/token` for one as usual.
3. **The SDK reports the refusal.** `track.attach()` calls `play()` on the element. When the browser refuses, the room emits `playbackBlocked` (once per element) and keeps the element in `room.playbackBlockedElements`. `renderBanner()` shows the banner while that list is not empty, with `bannerText()`.
4. **One click resumes everything.** The banner's click handler calls `room.resumePlayback()` as its first statement, then hides the banner once the list is empty. Browsers accept `play()` only while they are handling the gesture: an `await` before it (a fetch, a dialog, another library's promise) can lose the gesture and the click does nothing.
5. **Pictures before the click.** Remote video is attached to a `<video muted>` made by the page (`track.attach(video)`). A muted element may autoplay, and the video track carries no sound anyway: the sound comes from the separate audio element. So a blocked visitor sees everyone at once, and only the audio waits for the click.
6. **Blocked again later.** The listener stays for the whole call: a new participant's audio, or the elements after a reconnect, can be refused again in some browsers, and `reconnected` checks the list once more.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `autoplay-<room>` that allows the camera and the microphone and nothing else, with a "seat" for reconnecting as the same identity.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Test where it blocks.** Safari on iOS and macOS, Chrome on Android, and desktop browsers with the site's sound setting on "Block" are the cases that show the banner. Automated browsers usually do not block, so try it by hand.
- **Viewers are the usual case.** Someone who joins with the camera or microphone usually clicked something on the way (a permission prompt, the Join button), and Safari lets a capturing page play the call. Someone who only watches from a link is the one who meets the block.
- **Size the banner for phones.** It is fixed to the bottom of the screen with a large button. Keep it above your own controls and do not cover it with a cookie banner.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id. A viewer link would get a token with `publish: false`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The banner never appears | The browser allowed the sound: nothing to do. To see it, open the watch link in Safari or a fresh private window |
| The click on the banner does nothing | Something runs before `room.resumePlayback()` in the handler; call it first |
| The banner comes back after a while | A new participant's audio was refused too; click once more. The listener handles it |
| The link opens the normal page | It needs `join=auto`, a valid room and a name; the page falls back to the Join button otherwise |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of `unlock.js` (the link, the banner text), of the token function (identity, grants, seats, the request limit), and of `server.mjs` started with a made-up secret. No request goes to purpleUMe.

More: [browser SDK: playback and autoplay](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
