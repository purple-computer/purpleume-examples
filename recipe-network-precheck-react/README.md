# React recipe: pre-call check

A Vite + React page that checks the camera, the microphone and the network before anyone joins: a camera preview, a level meter that moves when you speak, the round trip from this browser to each purpleUMe region, and a short list of what is wrong. The person picks a camera and a microphone, and the call starts with them. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and `listRegions` / `measureRtt` of [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. The check itself needs no token and is not billed. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-network-precheck-react&project-name=recipe-network-precheck-react&repository-name=recipe-network-precheck-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/Precheck.tsx`](src/Precheck.tsx) | The check: the camera preview, the microphone meter, the device lists, and `measureRegions` with `listRegions` and `measureRtt` |
| [`src/checks.ts`](src/checks.ts) | The arithmetic: the verdict from round trip and jitter, the best region, the loudness of the microphone, and the warnings |
| [`src/App.tsx`](src/App.tsx) | The check and the join form; **Join** says **Join anyway** when something is wrong, and never keeps anyone out |
| [`src/Call.tsx`](src/Call.tsx) | The call: `useCamera` and `useMicrophone` with the devices picked in the check |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token for camera and microphone |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-network-precheck-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000. Allow the camera and microphone, say something, and wait for the round trips. Then join, and join the same room from a private window. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-network-precheck-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Camera.** The check calls `getUserMedia` for video and shows it in a mirrored `<video>`. Once the browser has been allowed a device, `enumerateDevices` returns the names, and the camera list fills in; picking one restarts the preview with that `deviceId`.
2. **Microphone.** A second `getUserMedia` for audio goes into an `AnalyserNode`. Once per animation frame, `levelOf` turns the time-domain samples into a loudness from 0 to 1 for the meter; the first time it passes a small threshold, the check says **Sound picked up**.
3. **Network.** `listRegions()` returns the regions; for each one that is available, `measureRtt({ pingUrl })` sends a warm-up request and then five timed ones on the kept-alive connection. The table shows the median round trip and the jitter, and `verdictFor` turns the best region's numbers into good, fair or poor. Neither call needs a token, and neither is billed. **Test again** measures again.
4. **Warnings.** `warnings()` puts what is wrong into words: a camera or microphone that could not start, a microphone that has heard nothing, a network that is slow or cannot reach purpleUMe. The button then says **Join anyway**: the check advises and never blocks.
5. **Joining.** Joining unmounts the check, which stops its preview streams. `useCamera({ deviceId })` and `useMicrophone({ deviceId })` in the call capture again with the devices that were picked, so the SDK owns those tracks from then on.

## Before you go live

- **Thresholds.** The verdict's limits (150 ms and 300 ms of round trip, 30 ms and 80 ms of jitter) suit a conversation. A one-way broadcast tolerates more; change `verdictFor` for your use.
- **Remember the choice.** Store the picked `deviceId`s in `localStorage` and preselect them next time. A device id stays the same for a site until the person clears its data.
- **Phones.** On a phone, offer the front and back camera with `facingMode` instead of a list of ids.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `NotAllowedError` under the camera or microphone | Allow the camera and microphone for the site in the browser, then reload |
| `NotReadableError` | Another application is using the device; close it and pick the device again |
| The meter does not move | Pick another microphone, and check that it is not muted in the system |
| **Network failed** | The page cannot reach `api.purpleume.com`: a firewall or a proxy blocks it. Try another network |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait after joining | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (camera and microphone without messages, seats, the request limit), of the arithmetic (verdicts, the best region, the loudness, the warnings) and of the check with stand-ins for the devices and the network (regions measured and failed, the device names, a missing microphone, a network that cannot be reached). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [Web SDK](https://purpleume.com/docs/web-sdk/), [network test](https://purpleume.com/network-test/).
