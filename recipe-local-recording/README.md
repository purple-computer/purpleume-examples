# Record a call in the browser with MediaRecorder

A call page with two record buttons. **Record me** records your own camera and microphone. **Record call** draws every video on the page into a canvas grid, mixes every voice with the Web Audio API and records that. When you stop, a download link appears with the file (WebM in Chrome and Firefox, MP4 in Safari). Everyone in the room sees a red **Recording** line while you record, sent as a room message. One HTML page with the browser SDK from a CDN, a small module with the recorder's arithmetic, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-local-recording&project-name=recipe-local-recording&repository-name=recipe-local-recording&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, `callStream()` (canvas grid and audio mix), `startRecording()` and `stopRecording()`, and the recording notice |
| [`public/recorder.js`](public/recorder.js) | The parts without a browser: the recording type, the file name, the grid cells and the notice format |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-local-recording
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones. Click **Record call** in one window: the other shows "Recording: *name*". Talk for a few seconds, click **Stop recording** and open the download link.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-local-recording/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Record me.** The SDK captured your camera and microphone when you joined; `publication.track.mediaStreamTrack` gives you the browser tracks. The page puts both in a `MediaStream` and hands it to `new MediaRecorder(...)`. Nothing extra is captured and the call is untouched.
2. **Record call: the picture.** `callStream()` makes a 1280×720 canvas and, 30 times a second, draws every `<video>` in the grid into it: `cell()` gives each video its place in a grid that stays close to square, and `fit()` keeps its shape inside the cell. `canvas.captureStream(30)` turns the canvas into a video track. A timer draws rather than `requestAnimationFrame`, which stops entirely in a background tab.
3. **Record call: the sound.** One `AudioContext`, created in the click, mixes your microphone and every remote audio track (`createMediaStreamSource` for each, all connected to one `MediaStreamDestination`). Someone who joins while you record is added from `trackSubscribed`, someone who leaves is removed on `trackUnsubscribed`, and a microphone captured again (`trackRestarted`) is added again. The SDK's audio elements keep playing the call for you; the mix only listens.
4. **The file.** `pickMimeType()` asks `MediaRecorder.isTypeSupported` for VP9, then VP8 WebM, then MP4 for Safari. The recorder hands over a chunk every second; on stop, the chunks become a `Blob` and an `<a download>` link with `URL.createObjectURL`. The file stays in the browser until the user saves it.
5. **Everyone knows.** Starting and stopping call `room.sendMessage('{"recording":true}', { topic: 'recording' })` (and `false`). Every page handles the `message` event and shows "Recording: *names*". Messages are not stored, so while you record, your page sends the notice to each person who joins (`to: identity`), trying again for a few seconds while `recipients` is 0.
6. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `rec-<room>` that allows the camera, the microphone and messages. A "seat" (the identity with an HMAC) lets the SDK get a new token for the same identity when it reconnects.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Ask first.** Recording other people needs their agreement, and the rules depend on where they are. The notice tells everyone; decide in your app who may record, and ask before the first recording if you need consent on record.
- **The tab is the recorder.** If the tab closes, the computer sleeps or the browser crashes, the recording ends, and what was not saved is lost. A background tab draws the canvas about once a second. For long recordings, upload the chunks to your storage as they arrive instead of keeping them in memory. For a recording that must not depend on one browser, run a [Go or Python participant](https://purpleume.com/docs/join-from-server/) that joins the room and writes the file.
- **What the canvas sees is what you get.** The grid is drawn from the videos on this page, at the size the browser receives them. Hidden or paused videos are left out.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The recording has no sound from the others | Check that you hear them first; click **Play sound** if it is shown, then record again |
| The recording freezes while the window was in the background | Keep the tab visible while recording, or record with a Go or Python participant |
| The others do not see the Recording line | Messages use a second WebSocket next to the call; look for a blocked connection in their browser console |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of `recorder.js` (type, file name, grid, notice), of the token function (identity, grants, seats, the request limit), and of `server.mjs` started with a made-up secret. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [messages](https://purpleume.com/docs/messages/), [join from the server](https://purpleume.com/docs/join-from-server/).
