# Keep the call visible in picture-in-picture, in plain JavaScript

People leave the call tab to look something up and lose sight of the person they are talking to. This page puts the call in a small window that stays on top of everything: in Chrome and Edge, a Document Picture-in-Picture window with the featured person's video and the **Mute**, **Camera off** and **Leave** buttons; in other browsers that can, the video alone in the browser's picture-in-picture window. Click a tile to choose who floats. One HTML file with no build step, a small module with the choices, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-picture-in-picture&project-name=recipe-picture-in-picture&repository-name=recipe-picture-in-picture&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/pip.js`](public/pip.js) | `pipKind` (what the browser offers), `pickFeatured` (who floats), `windowSize`, `popOutLabel` |
| [`public/index.html`](public/index.html) | The page: the stage with the featured person, `feature()`, `popOut()`, the Media Session actions, and the call |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-picture-in-picture
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private), type a name in each and click **Join** in both. The other person appears on the stage. Click **Pop out**: in Chrome or Edge a small window opens with their video and the three buttons; switch to another tab or app and it stays on top. Click **Back to the tab**, or close the small window, to bring the stage back. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-picture-in-picture/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **One stage, attached twice.** A remote track can be attached to more than one element. Each camera plays in its tile, and the featured one also plays in the stage's `<video>` through `track.attach(stageVideo)`. When the featured person changes, `feature()` detaches the old track from the stage with `track.detach(stageVideo)` and attaches the new one to the same element, so a floating window stays open across the change.
2. **Who floats.** `pickFeatured` returns the person you clicked while their camera is subscribed, and otherwise the first remote participant with a camera, in join order. When that person leaves, the next one takes the stage; with nobody left, the stage says it is waiting.
3. **What the browser offers.** `pipKind` returns `document` where `window.documentPictureInPicture` exists (Chrome and Edge on desktop), `video` where `document.pictureInPictureEnabled` is true (Safari, for example), and `none` otherwise, where **Pop out** is disabled and the call stays in its tab.
4. **The floating window with buttons.** `popOut()` calls `documentPictureInPicture.requestWindow()` with a size from `windowSize`, copies the page's style element into it, and moves the whole stage there. Moving an element to another document keeps it playing: the tracks stay attached and nothing is subscribed again. The buttons keep their handlers. When the window closes (`pagehide`), the stage moves back.
5. **The video alone.** Where only element picture-in-picture exists, `popOut()` calls `requestPictureInPicture()` on the stage's video. The page registers Media Session actions (`togglemicrophone`, `togglecamera`, `hangup`) where the browser offers them, so the floating window can show mute, camera and hang-up buttons of its own, and reports the state with `setMicrophoneActive` and `setCameraActive`.
6. **Floating by itself.** The page also registers the `enterpictureinpicture` action. Browsers that support it may float the call when the person switches tabs, without a click; elsewhere, opening the window needs a click on **Pop out**.
7. **Sound.** Audio plays from the audio elements the SDK creates, which stay in the page, so the voices go on whether the video floats or not.
8. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `pip-<room>` that allows the camera and the microphone, with a "seat" for reconnecting as the same identity.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Follow the speaker.** To float whoever is talking instead of the person clicked, measure the audio level of each remote microphone, as the [`recipe-active-speaker-vanilla`](../recipe-active-speaker-vanilla/) example does, and pass the loudest identity to `pickFeatured` as the pinned one.
- **A small window needs a small picture.** The floating video is a few hundred pixels wide. Ask for a lower layer with `publication.setQuality('low')` for the featured track while it floats, or turn on adaptive stream (`Room.connect(token, { adaptiveStream: true })`), and the download shrinks; see [Simulcast](https://purpleume.com/docs/simulcast/).
- **Phones.** Mobile browsers handle the camera and background tabs their own way; on phones the system may pause the camera while the page is hidden, and the SDK captures it again when the page returns. Try the page on the phones your users have.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera, the microphone and picture-in-picture only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| **Picture-in-picture is not available in this browser** | The browser offers neither API; use Chrome, Edge or Safari on a desktop |
| `Picture-in-picture: ... user activation` | The browser opens the window only from a click; click **Pop out** again |
| The floating window is black | The featured person has turned their camera off; click another tile |
| **Waiting for someone with a camera...** | Nobody else in the room publishes a camera yet |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the choices (what each browser offers, who floats when someone is pinned or leaves, the window size, the button), of the token function (the identity and grants in the token, seats, the room and name checks, the request limit), and of `server.mjs` started with a made-up secret (the page, `/healthz`, nothing else from the folder, refused requests). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [simulcast](https://purpleume.com/docs/simulcast/).
