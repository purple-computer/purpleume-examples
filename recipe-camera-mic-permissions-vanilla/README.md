# Camera and microphone permissions in plain JavaScript

A pre-join check: one **Check camera and microphone** button asks the browser for access after a click, shows a preview, and puts each failure into words a user can act on: access blocked, no device, a device held by another app, an http:// page. A laptop without a camera joins with the microphone only; a computer with neither joins as a listener. One HTML file with no build step, a small module with the check, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-camera-mic-permissions-vanilla&project-name=recipe-camera-mic-permissions-vanilla&repository-name=recipe-camera-mic-permissions-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: permission states, the **Check** button, device menus, then the call with what passed |
| [`public/devices.js`](public/devices.js) | The check without the room: `getUserMedia` with a fallback to each device alone, error names mapped to messages, `navigator.permissions` states, menus from `enumerateDevices` |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token that allows the camera and the microphone |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-camera-mic-permissions-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `PURPLEUME_API_SECRET` in `.env`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private). Click **Check camera and microphone**, allow access, and join. To see the failure messages, block the camera for `localhost` in the browser's site settings and check again, or quit the browser's access to the camera from another app such as OBS.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-camera-mic-permissions-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Before asking.** Where `navigator.permissions.query` knows `camera` and `microphone` (Chrome and Edge; Firefox and Safari not always), the page lists the state. `denied` means the browser will not show a prompt at all, so the page says how to allow access in the site settings instead.
2. **Asking after a click.** `checkDevices` calls `getUserMedia({ video, audio })` from the button's handler. When both together fail with `NotFoundError`, it asks for each device alone, so a missing camera does not cost the microphone. Denied and in-use errors apply to the pair and are not asked again, which would show the prompt twice.
3. **Words for each failure.** `kindOf` maps `NotAllowedError`, `NotFoundError`, `NotReadableError`, `OverconstrainedError` and a missing `navigator.mediaDevices` (an http:// page) to a kind, and the SDK's codes `device_permission_denied`, `device_not_found` and `device_in_use` to the same kinds. `explain` turns a kind into a sentence.
4. **Menus.** After access is allowed once, `enumerateDevices` returns labels; the menus are filled from it and the choice is kept in `localStorage`. Picking another device runs the check again with it, and `devicechange` refreshes the menus.
5. **Joining with what passed.** The test tracks are stopped so the devices are free, then `Room.connect` and `publishCamera` / `publishMicrophone` with the chosen `deviceId`, only for the devices that passed. A failure there gets the same sentences. During the call, `trackEnded` reports a device that went away and `devicesChanged` publishes it again when it comes back; `playbackBlocked` shows **Start audio**.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may join.** `api/token.js` gives a token to anyone who opens the page. In your application, check who is signed in, decide whether they may enter the room, and take the identity from your user id.
- **The words.** Write the messages for your users' browsers and languages; Safari and Firefox name their settings differently from Chrome. Link to your own help page with screenshots.
- **iOS.** Safari on iPhone may ask again on each visit and releases the camera when the tab goes to the background. Run the check every time the call screen opens; the SDK restarts capture when the page returns (`trackRestarted`).
- **HTTPS.** Browsers allow the camera and the microphone only on `https://` pages and on `localhost`.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `The browser is not allowing the camera and microphone` | Click the camera icon or the padlock in the address bar and allow access, then **Check again**. On macOS, also allow the browser under System Settings > Privacy & Security > Camera / Microphone |
| `... is in use by another app` | Close the other app that holds the camera (a video call, OBS, the Camera app) and check again |
| `This page must be opened over https://` | Open it on `https://` or on `localhost` |
| The device menus show `Camera 1` instead of names | Access has not been allowed yet; labels appear after the first successful check |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the check (each error name to its kind and sentence, the fallback to the microphone alone, listener when there is nothing, no second prompt after a denial, permission states, device menus), of the token function (grants, seats, room and name checks, the request limit) and of `server.mjs` (the page, its module, nothing else from the folder, `/healthz`). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/#errors), [server SDKs](https://purpleume.com/docs/server-sdks/).
