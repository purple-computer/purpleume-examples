# React recipe: screen sharing

A Vite + React call with a **Share screen** button. The shared screen goes large with the cameras beside it, one person presents at a time, and the server decides who may share through the `screen` source in the token. Built on `useScreenShare()` and `useTracks()` of [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-screen-share-react&project-name=recipe-screen-share-react&repository-name=recipe-screen-share-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/ShareButton.tsx`](src/ShareButton.tsx) | `useScreenShare()`: starts and stops sharing in the click, and is disabled with the presenter's name while someone else shares |
| [`src/Stage.tsx`](src/Stage.tsx) | The first screen track large and the cameras in a strip beside it; a grid while nobody shares |
| [`src/presenter.ts`](src/presenter.ts) | Who is on the stage, and who gives way when two people start sharing at the same moment |
| [`src/App.tsx`](src/App.tsx), [`src/Call.tsx`](src/Call.tsx) | The join form, `RoomProvider`, and the camera and microphone |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token whose `sources` include `screen` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later, a desktop browser and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-screen-share-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, join the same room from both, and click **Share screen** in one. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-screen-share-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Who may share.** `api/token.js` signs tokens with `sources: ['camera', 'microphone', 'screen']`. A token without `screen` cannot publish a screen; that is where your app decides who presents.
2. **Starting.** **Share screen** calls `toggle()` of `useScreenShare()` inside the click handler, because the browser opens its picker only in a click. Closing the picker rejects with `device_permission_denied`, and the page says **Sharing was cancelled**.
3. **Stopping.** **Stop sharing** calls `toggle()` again. When the person uses the browser's own **Stop sharing** bar instead, the capture ends, the SDK unpublishes the screen, and `enabled` of the hook turns false by itself, so the button is right either way.
4. **The stage.** `useTracks({ sources: ['screen'] })` lists the screen tracks in the room. `Stage` puts the first one large with `VideoTrack`, and the camera tiles from `useParticipants()` in a strip beside it. Your own screen is not drawn on your page: it would repeat inside itself, so you see **You are sharing your screen**.
5. **One presenter.** While another participant's screen is in the list, **Share screen** is disabled and says who is presenting. Because the state comes from the tracks, someone who joins during a share sees the screen and the disabled button at once.
6. **Two at once.** If two people press **Share screen** at the same moment, both screens are published for an instant. Every page applies the same rule (the larger identity gives way), so exactly one share stays.

## Before you go live

- **Presenters only.** Here every participant may share. In your application, put `screen` in `sources` only for hosts and presenters in `api/token.js`, and hide the button for the others.
- **Audio.** Screen share sends video only. A video played on the shared screen is heard only through the presenter's microphone.
- **Mobile.** Most mobile browsers cannot capture the screen. Hide the button where `navigator.mediaDevices.getDisplayMedia` is missing.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.
- **HTTPS.** Browsers allow the camera, the microphone and screen capture only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| **Sharing was cancelled** | The picker was closed. On macOS, also allow screen recording for the browser in System Settings > Privacy & Security |
| `forbidden` after **Share screen** | The token has no `screen` source; check the grants in `api/token.js` |
| The button says **... is presenting** | Someone else is sharing. It comes back when they stop |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the `screen` source, seats, the request limit), of the presenter rules, of `ShareButton` (start and stop, disabled while someone else presents, a closed picker, giving way) and of `Stage` (grid, stage, your own screen). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [browser SDK](https://purpleume.com/docs/web-sdk/).
