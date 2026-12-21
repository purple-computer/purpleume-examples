# React recipe: switch camera, microphone and speaker during a call

A Vite + React call with a **Devices** panel: three menus that switch the camera, the microphone and the speaker without leaving the room. A muted microphone stays muted on the new device, the menus show the device each track really comes from, and the choices are saved for the next call. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-device-switch-react&project-name=recipe-device-switch-react&repository-name=recipe-device-switch-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/DeviceSettings.tsx`](src/DeviceSettings.tsx) | The three menus from `useMediaDevices`; `switchCamera` and `switchMicrophone` call `start({ deviceId })`, `switchSpeaker` hands the id to `RoomAudio`; the notice when a device is unplugged |
| [`src/preferences.ts`](src/preferences.ts) | Saves the choices in `localStorage` (id and label), finds a saved device again, reads the device of a live track, and tells whether the browser can choose a speaker |
| [`src/Call.tsx`](src/Call.tsx) | Publishes on the saved devices when they are still plugged in (with `startOn`, the default when one went away), the mute button and the tiles |
| [`src/App.tsx`](src/App.tsx) | The join form, `RoomProvider`, and `RoomAudio` with `outputDeviceId` |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token for the camera and the microphone |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-device-switch-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. Plug in a USB camera or a headset, pick it in the **Devices** panel of one window, and watch the other window. Use headphones, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-device-switch-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The lists.** `useMediaDevices('videoinput')`, `('audioinput')` and `('audiooutput')` return the devices and update them when one is plugged in or removed. Labels are empty until the page has been allowed a camera or microphone, so the panel names them "Camera 1", "Camera 2" until then.
2. **What is selected.** Each menu shows the device of the live track (`mediaStreamTrack.getSettings().deviceId`), not the last click, so a failed switch or a device the browser picked itself still reads right.
3. **Camera and microphone.** `camera.start({ deviceId })` on a published camera captures the new device, unpublishes the old track and publishes the new one under the same source. The others get `trackUnpublished` and `trackPublished`, and `@purpleume/react` gives their tile the new track; nobody leaves the room. A new microphone track starts unmuted, so `switchMicrophone` calls `setMuted(true)` again when it was muted. While a switch runs, `pending` is true and the menus are disabled, so a double click does not publish twice.
4. **Speaker.** The chosen id goes to `<RoomAudio outputDeviceId={...} />`, which calls `setSinkId` on every remote audio element, including the ones of people who join later. Browsers without `setSinkId` (Safari on iOS, for example) play on the system's output; the menu is then disabled.
5. **Next time.** Each choice is saved in `localStorage` with its id and its label. When the next call starts, `pickDevice` finds the device by id, then by label (browsers give devices new ids after site data is cleared and in private windows), and otherwise uses the browser's default. `start({ deviceId })` asks the browser for exactly that device, so a headset unplugged between the list and the start fails with `device_not_found`; `startOn` then forgets the saved device and starts once on the default. Any other failure is shown above the tiles.
6. **Unplugged during the call.** The SDK unpublishes the track and fires `trackEnded` with the reason `device_lost` (also when access is revoked). No other device is started: the panel says that the camera or microphone was disconnected, and it stays off until the person picks one. A microphone that was muted comes back muted.

## Before you go live

- **A switch that fails.** The old track is unpublished before the new device is published, so a new camera that cannot start (in use by another app) leaves the camera off. The panel shows the error; pick the previous device again, or check the new one with `getUserMedia` before calling `start`.
- **Preview before switching.** For a settings dialog with a preview, open the chosen camera with `getUserMedia({ video: { deviceId: { exact: id } } })`, show it, stop it when the dialog closes, and call `start` only on **Apply**. On Windows a camera serves one app at a time, so stop the preview before `start`.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The menus say "Camera 1", "Microphone 1" | The page has not been allowed a camera or microphone yet; allow it and the labels appear |
| `Camera: the camera could not be started (it may be in use)` | Another app or tab holds that camera; close it, or pick another one |
| `Your camera was disconnected` | It was unplugged, or access was revoked; pick a camera in the **Devices** panel |
| The speaker menu is disabled | The browser cannot choose an output for a page; change the output in the system settings |
| `Camera: no camera matches the request` when the call starts | No camera is plugged in, or it went away; plug one in and pick it in the **Devices** panel |
| The new device works but the next call starts on the default | The saved device was not found by id or label; pick it again |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (grants, seats, the request limit), of the saved choices (id, then label, then the default), and of the panel (the selected device comes from the track, a camera switch calls `start` and is saved, a muted microphone stays muted, a failed switch is shown and not saved, an unplugged device is shown and a muted microphone comes back muted, the speaker goes to `RoomAudio`, menus are disabled while switching). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [browser SDK](https://purpleume.com/docs/web-sdk/).
