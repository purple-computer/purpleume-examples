# Screen sharing in a plain JavaScript video call

A call page with a **Share screen** button for presenters. The shared screen fills a stage with the presenter's name on it, and the camera tiles move into a strip below; when sharing ends, from the button or from the browser's own "Stop sharing" bar, the page goes back to the grid. Who may present is decided by the token server, not by the page. One HTML file with no build step, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top, and a moderated screen share counts as one more video. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-screen-share-vanilla&project-name=recipe-screen-share-vanilla&repository-name=recipe-screen-share-vanilla&env=PURPLEUME_API_SECRET,PRESENTER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20presenters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the presenters' passcode. On Vercel, `public/index.html` is served as a static file and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, the **Share screen** button, and the stage that shows a screen track |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the presenters' passcode, limits requests per IP address, and signs a token whose sources include `screen` for presenters only |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, and a desktop browser (phones generally cannot share their screen from a web page).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-screen-share-vanilla
   npm install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `PRESENTER_PASSCODE`. Then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private). In the first, type the passcode before **Join**; in the second, leave it empty. Only the first gets **Share screen**. Share a window and watch it fill the stage in the second.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-screen-share-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `PRESENTER_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Presenters are decided on the server.** `/api/token` compares the passcode in the request with `PRESENTER_PASSCODE` (in constant time; a wrong one answers 403). A presenter's token allows `sources: ['camera', 'microphone', 'screen']`, everyone else's `['camera', 'microphone']`. Hiding the button is only for looks: an attendee who edits the page and calls `publishScreen()` gets `forbidden`, because the token does not allow the source.
2. **The button.** The page shows it when `room.localParticipant.permissions.sources` includes `screen` and the browser has `getDisplayMedia`. Its click handler calls `publishScreen({ contentHint: 'detail' })` directly, because browsers open the picker only from a user gesture. Cancelling the picker rejects with `device_permission_denied`, which the page reports as "Screen sharing was cancelled".
3. **Stopping.** **Stop sharing** calls `unpublish('screen')`. When the presenter ends sharing from the browser's own bar instead, the SDK unpublishes the track and fires `trackUnpublished` for your own publication; the page resets the button and the layout there.
4. **Viewers.** `trackSubscribed` branches on `track.source`: `screen` goes to the stage with "*name* is presenting", cameras go to tiles. `trackUnsubscribed` for the screen empties the stage and the CSS class `presenting` comes off, so the grid returns.
5. **Reconnecting keeps the role.** The function returns a "seat": the identity, the role and an HMAC of both with the room. The SDK's `getToken` sends it back on reconnect and gets a token with the same sources; an attendee who edits `attendee` into `presenter` in the seat gets 400.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who presents.** A shared passcode is a stand-in. In your application, take the role from the signed-in user (the teacher, the host, the support agent) in `api/token.js`, and take the identity from your user id.
- **Sound.** The shared screen carries video only. A presenter who plays a video with sound is heard only through their microphone; the page says so next to the button.
- **Legibility.** Screen shares are sent as one encoding and tuned for sharp text (`contentHint: 'detail'`). Sharing one window instead of a large monitor keeps text readable for viewers on slower links.
- **The request limit.** It is counted in memory, per instance on Vercel, and also slows down passcode guessing. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow screen capture, the camera and the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `passcode: not the presenters' passcode` | Type the passcode exactly, or leave the field empty to join as an attendee. With `PRESENTER_PASSCODE` unset or shorter than 12 characters, nobody can present |
| No **Share screen** button | You joined without the passcode, or the browser cannot capture the screen (most phones) |
| `Screen sharing was cancelled.` | The picker was closed without choosing; click **Share screen** again |
| The shared screen is black on macOS | Allow the browser under System Settings > Privacy & Security > Screen Recording, then restart it |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: screen only with the right passcode, a wrong passcode refused, a short server passcode letting nobody present, seats that keep the role and cannot be edited, the room and name checks, and the request limit. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/#screen-share), [server SDKs](https://purpleume.com/docs/server-sdks/).
