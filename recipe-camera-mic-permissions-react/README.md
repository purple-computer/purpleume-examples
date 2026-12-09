# React recipe: ask for the camera and microphone

A Vite + React pre-join screen that asks for the camera and microphone after a click, says in plain words what went wrong (access blocked, no device, device in use by another app), shows a preview and a level meter, and joins the purpleUMe room with what works: both, the microphone only, the camera only, or neither, to watch and listen. The token allows the same sources. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-camera-mic-permissions-react&project-name=recipe-camera-mic-permissions-react&repository-name=recipe-camera-mic-permissions-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/devices.ts`](src/devices.ts) | `checkDevices()`: one prompt for both devices, and only on failure a request per device; `classify()` turns browser errors and SDK codes into `denied`, `missing`, `busy` or `failed`; the words for each |
| [`src/PreJoin.tsx`](src/PreJoin.tsx) | The **Check devices** button, the outcome per device, the preview, the level meter and the join button for what works; checks again when a device is plugged in |
| [`src/Call.tsx`](src/Call.tsx) | Publishes what the check found, explains a `PurpleumeError` from `camera.start()`, and reacts to `trackEnded` and `devicesChanged` |
| [`src/App.tsx`](src/App.tsx), [`src/session.ts`](src/session.ts) | `RoomProvider`, and the requests to `/api/token` with the person's choice |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token whose `sources` are what the person can send, or `publish: false` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-camera-mic-permissions-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 and press **Check devices**. To see the other outcomes, block the camera for `localhost` in the site settings of the address bar, or open the camera in another app first (on Windows a camera serves one app at a time), and press **Check again**. Join the same room from a private window to see the other side.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-camera-mic-permissions-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The prompt follows a click.** Nothing is asked when the page loads, unless `navigator.permissions` says both devices are already allowed: then no prompt can appear and the check runs at once. Firefox and Safari may not answer for cameras, which counts as not known yet.
2. **One prompt, then the details.** `checkDevices()` asks for audio and video together. When that fails with `NotFoundError` or `NotReadableError`, it asks for the microphone and then the camera on their own, to find out which one is missing or busy. When it fails with `NotAllowedError`, it does not ask again: a blocked device fails at once, and a dismissed prompt would come back twice. Only when the browser says one device is blocked and the other allowed does it ask for the allowed one.
3. **Words for each outcome.** Blocked: where to allow it in the address bar. Missing: plug one in, and the page listens for `devicechange` and checks again by itself. Busy: close the other app. The preview and the meter read the test capture, which is stopped before joining so that the camera light goes off and the SDK can capture again.
4. **A token for what works.** The join button says what you will send (**Join**, **Join with microphone only**, **Join with camera only**, **Join to watch and listen**). `/api/token` gets `camera` and `microphone` and signs a token with only those `sources`, or with `publish: false` when neither works. The server then refuses a camera that the page did not offer.
5. **In the call.** `Call` starts only the wanted devices with `useCamera().start()` and `useMicrophone().start()`. A failure there is a `PurpleumeError` with the code `device_permission_denied`, `device_not_found` or `device_in_use`; `classify()` maps the code to the same words, and a **Try the camera again** button appears. `trackEnded` reports a device that went away during the call, and `devicesChanged` (a device plugged in) starts a wanted device that is not published.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **Changing your mind in the call.** A person who joined with the microphone only has a token without the camera. To let them add it later, leave and join again with a new token, or give every token both sources and keep the choice in the page only.
- **Words for your users.** The browser's site settings are in different places in Chrome, Edge, Firefox and Safari, and on phones. Add a short guide with pictures for the browsers your users have, and on macOS mention System Settings > Privacy & Security, which can block the browser itself.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **HTTPS.** Browsers offer the camera and microphone only on `https://` pages and on `localhost`; elsewhere the page says so.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Blocked, and allowing it in the address bar changes nothing | Reload the page after changing the site setting; on macOS also allow the browser in System Settings |
| No prompt appears and the check says blocked | The site was blocked earlier: allow it in the site settings |
| Busy, with no other app open | Another browser tab may hold the camera; close it, or restart the browser |
| `This browser offers no camera or microphone here` | Open the page on `https://` or `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (sources for each choice, `publish: false`, seats, the request limit), of the check (one request when both work, a request per device for a missing or busy one, no second request after a block), of the words, of the pre-join screen (nothing asked before the click, a microphone-only join) and of the call (only wanted devices are started, an SDK error is explained, `devicesChanged` tries again). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
