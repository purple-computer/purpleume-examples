# Switch camera, microphone and speaker during a call, in plain JavaScript

A call page with three menus: camera, microphone and speaker. Picking another camera or microphone mid-call replaces what the others receive; picking another speaker moves every voice in the call to it. The menus follow devices being plugged in and out, and the page remembers the last choice for the next visit. One HTML file with no build step, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-device-switch-vanilla&project-name=recipe-device-switch-vanilla&repository-name=recipe-device-switch-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/index.html` is served as a static file and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, fills the three menus, and `switchTo()` and `useSpeaker()`, which do the switching |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-device-switch-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private), type a name in each and click **Join** in both. With a second camera or a headset connected, pick it in one window and watch the other.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-device-switch-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Menus after joining.** `navigator.mediaDevices.enumerateDevices()` returns empty labels until the page has camera and microphone access, so the menus are filled after the first `publishCamera()` and `publishMicrophone()`. Each menu shows the device in use, read from `track.mediaStreamTrack.getSettings().deviceId`.
2. **Switching the camera or the microphone.** A participant publishes one camera and one microphone at a time. `switchTo()` detaches the old track, calls `room.localParticipant.unpublish(publication)`, then `publishCamera({ deviceId })` or `publishMicrophone({ deviceId })`. The others get `trackUnsubscribed` for the old track and `trackSubscribed` for the new one, and their pages attach it like any other. If the chosen device fails (unplugged, busy), the page publishes the default device again and says so. The menu is disabled until the switch has settled.
3. **Switching while muted.** If the microphone (or the camera) is muted, a new choice is only remembered. It is published when the person unmutes, so nothing from the new device is sent while they believe they are muted.
4. **The speaker.** Sound plays from the audio elements the SDK creates for each remote microphone. `useSpeaker()` calls `setSinkId()` on all of them and keeps the id, and `trackSubscribed` applies it to audio elements created later, for people who join after the change. The speaker menu is hidden where `setSinkId` is missing (Safari on iOS, where the system decides).
5. **Devices coming and going.** `devicesChanged` refreshes the menus. When the device in use goes away, the SDK unpublishes it and fires `trackEnded`; the page publishes the default device and tells the person.
6. **The last choice.** The device ids go to `localStorage` and are tried first at the next join; when a saved device is gone, the default one is used.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `devices-<room>` that allows the camera and the microphone and nothing else, with a "seat" for reconnecting as the same identity.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **The short gap.** Between `unpublish` and the new publish, the others see no picture from you for a moment. Keep the tile in place (as here) so the layout does not jump.
- **Device ids.** Browsers give each site its own device ids, and some reset them when the site's data is cleared. Treat a saved id as a hint and always keep the fallback to the default device.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone, and list devices with labels, only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| The menus say "Camera 1", "Camera 2" | The page has no camera access yet; allow it and join again |
| No speaker menu | The browser has no `setSinkId` (Safari on iOS); the system chooses the output |
| `Could not use that camera (device_in_use)` | Another app holds the camera; close it and pick the camera again |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: the identity and grants in the token, seats, the room and name checks, and the request limit. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
