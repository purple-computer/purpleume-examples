# Noise suppression, echo cancellation and music mode

Browsers clean up the microphone for talking: echo cancellation, noise suppression and automatic gain. That helps a meeting and flattens a guitar or a singer. This call page captures the microphone with your own constraints and publishes that track: **Voice** turns the three on, **Music** turns them off, and the switch works during the call. A line under the switch shows what the browser actually applied, and music mode asks for headphones. One HTML page with the browser SDK from a CDN, a small module with the two modes, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-audio-constraints&project-name=recipe-audio-constraints&repository-name=recipe-audio-constraints&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/constraints.js`](public/constraints.js) | The two modes, the constraints for `getUserMedia`, and the line that reads back `getSettings()` |
| [`public/index.html`](public/index.html) | The page: joins the room, `publishMicrophone()` captures with the mode and publishes with `publishTrack`, and the mode and microphone pickers |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-audio-constraints
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 on two computers, or in two windows with headphones, and join the same room. Play music near one microphone and switch between **Voice** and **Music** in that window: in voice mode the browser treats much of the music as noise and evens out its level; in music mode it comes through as the microphone hears it.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-audio-constraints/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Two sets of constraints.** `MODES` in `constraints.js` holds `echoCancellation`, `noiseSuppression` and `autoGainControl`: all `true` for voice, all `false` for music. `audioConstraints(mode, deviceId)` adds the chosen microphone as `deviceId: { exact }`, so the browser does not quietly take another one.
2. **Your own capture, published as the microphone.** `publishMicrophone()` in the page calls `navigator.mediaDevices.getUserMedia({ audio })` and publishes the track with `room.localParticipant.publishTrack(track, { source: 'microphone' })`. The others receive it like any microphone; the token's `sources` must allow `microphone`.
3. **Switching during the call.** A change of mode or microphone captures the new track first, then calls `unpublish('microphone')`, stops the old track and publishes the new one. The others hear a short gap and then the new sound, without a reconnect. Changes run one after another, so fast clicks cannot publish two microphones.
4. **What the browser applied.** Constraints are requests. After each capture the page reads `track.getSettings()` and shows, for example, "echo cancellation off, noise suppression off, auto gain off, 48 kHz, mono", and names any setting the browser did not apply.
5. **Looking after your own track.** The SDK captures, restarts and stops the tracks of `publishCamera` and `publishMicrophone` by itself. A track you pass to `publishTrack` is yours: the page stops the old one, tells the user when it ends (`ended`, for example a USB microphone pulled out), and refills the picker on `devicesChanged`.
6. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `audio-<room>` that allows the camera and the microphone and nothing else, with a "seat" for reconnecting as the same identity.

When you only need the three switches and want the SDK to look after the capture, `publishMicrophone({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId })` takes the same options; to change them, `unpublish('microphone')` and publish again.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Headphones in music mode.** With echo cancellation off, the others' voices come back through an open speaker. For a lesson where both sides play, ask both to wear headphones. The mode is the sender's: each person decides how their own microphone is processed.
- **Browsers differ.** Safari and Firefox honour these constraints differently, and some audio interfaces and laptops process the sound in hardware whatever you ask. Keep the "Applied" line, or log it, when you support users.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `OverconstrainedError` or `Could not switch` after choosing a microphone | The microphone was unplugged; pick another or **Default** |
| The "Applied" line says the opposite of what you chose | The browser or the device ignored the request; try another browser, or turn the processing off in the device's own settings |
| The others hear themselves | You are in music mode on speakers; wear headphones or go back to voice mode |
| Microphones are listed as "Microphone 1, 2" | Labels appear once the microphone is allowed; they fill in after you join |
| `device_permission_denied` or `NotAllowedError` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of `constraints.js` (modes, the exact device, the settings line, the picker), of the token function (identity, grants, seats, the request limit), and of `server.mjs` started with a made-up secret. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
