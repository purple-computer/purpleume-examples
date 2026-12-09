# Check camera, microphone and network before joining, in plain JavaScript

Most calls that go wrong go wrong before they start: the browser has no camera permission, the wrong microphone is picked, or the network blocks the call. This lobby checks all three in order, before any token exists: a camera preview, a microphone meter that has to move while the person speaks, and the round trip to every connection point of the call with the SDK's `measureRtt`. Each row turns green, yellow or red with a sentence and a fix, and **Join** uses the devices that passed. One HTML file with no build step, a small module with the verdicts, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. The check itself is not billed. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-network-precheck-vanilla&project-name=recipe-network-precheck-vanilla&repository-name=recipe-network-precheck-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/precheck.js`](public/precheck.js) | The verdicts: `deviceProblem` (getUserMedia errors), `cameraVerdict`, `rmsLevel` and `micVerdict`, `networkVerdict`, `summary` |
| [`public/index.html`](public/index.html) | The lobby (preview, meter, device menus, the three rows, `checkNetwork()`), then the call with the chosen devices |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-network-precheck-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 and click **Check my camera, microphone and network**. Allow the camera and the microphone, and say something while the meter listens. The three rows say, for example, **The camera works (1280x720)**, **The microphone hears you** and **The network is fine: 12 ms to Tokyo, JP**. Type a name and click **Join**; do the same in a private window to have someone to talk to. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-network-precheck-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **One click starts it.** The check starts from a button, because browsers let an `AudioContext` run only after a click, and the person should know why the camera prompt appears.
2. **The camera.** The page opens the chosen camera with `getUserMedia` and shows it in a mirrored preview. When the first picture arrives, `cameraVerdict` passes with its size. A refusal becomes a sentence and a fix in `deviceProblem`: `NotAllowedError` (allow it in the address bar), `NotFoundError` (connect one), `NotReadableError` (another app holds it).
3. **The microphone.** An `AnalyserNode` reads the microphone; `rmsLevel` turns each frame into a loudness from 0 to 1 and draws the meter. After three seconds, `micVerdict` passes if the loudest frame was above `SILENCE`, and otherwise suggests the mute switch or another microphone.
4. **The menus.** Device labels are empty until the page has access, so the menus are filled after the first `getUserMedia`. Picking another device checks again; plugging a headset in refreshes the menus.
5. **The network.** `checkNetwork()` calls `listRegions()` and measures every connection point with `measureRtt({ pingUrl })`, three samples each, at the same time. Neither needs a token. `networkVerdict` takes the closest one, since the SDK connects through the edge with the lowest round trip: no answer at all fails (a firewall or VPN), more than 250 ms or a wide spread warns, anything else passes.
6. **Join.** `summary` puts the worst row next to **Join**, which stays enabled: a warning is not a wall. The preview is stopped, and the SDK opens the devices that passed with `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })`; a device that failed is left out, so a person without a camera can still join with sound.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `precheck-<room>` that allows the camera and the microphone, with a "seat" for reconnecting as the same identity. The page asks for it only when the person clicks **Join**.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **What it does not check.** Round trip says little about upload bandwidth and packet loss, which change during the call. The [network test](https://purpleume.com/network-test/) checks more; during the call, `connectionQuality` and `getStats()` tell you.
- **Remember the choice.** Save the device ids that passed (for example in `localStorage`) and select them on the next visit, as the [`recipe-device-switch-vanilla`](../recipe-device-switch-vanilla/) example does. Browsers can reset ids, so keep the default as the fallback.
- **The thresholds.** 250 ms and the loudness of `SILENCE` are this page's choices. Adjust them to your users, and word a far result as distance, not as a fault of their connection.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone, and list devices with labels, only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| **The browser does not let this page use the camera** | Allow the camera in the address bar (or in the system settings on macOS) and click **Check again** |
| **The camera is busy** | Close the other app or tab that uses it |
| **The microphone is open but heard nothing** | Speak while the meter listens, check the headset's mute switch, or pick another microphone |
| **No connection point of the call answered** | A company network, VPN or content blocker may block the call; try another network |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests of the verdicts (every getUserMedia error, the camera, the loudness of sample frames, the microphone, the network from measured connection points, the summary), of the token function (the identity and grants in the token, seats, the room and name checks, the request limit), and of `server.mjs` started with a made-up secret (the page, `/healthz`, nothing else from the folder, refused requests). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [network test](https://purpleume.com/network-test/).
