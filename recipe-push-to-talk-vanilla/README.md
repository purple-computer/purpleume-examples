# Push-to-talk in plain JavaScript

A call page where everyone starts muted and talks while holding the Space bar or a large **Hold to talk** button. **Lock open** keeps the microphone on for a longer turn. Losing the focus lets go, so a key released in another window never leaves the microphone open. A green **Talking** badge shows on each person's tile while their microphone is open, yours included. One HTML page with the browser SDK from a CDN, a small module with the push-to-talk state, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-push-to-talk-vanilla&project-name=recipe-push-to-talk-vanilla&repository-name=recipe-push-to-talk-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/ptt.js`](public/ptt.js) | `createPushToTalk()`: open while any hold (key, button) or the lock is on, and `isTyping()` for text fields |
| [`public/index.html`](public/index.html) | The page: joins muted, the key, pointer, blur and visibility handlers, and the Talking badges from `trackMuted` |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-push-to-talk-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones. Hold Space in one window while you talk: the **Talking** badge appears on your tile in the other window, and goes when you let go.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-push-to-talk-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Published once, muted at once.** After joining, the page calls `publishMicrophone()` and then `setMuted('microphone', true)`, so the call starts silent. Talking only calls `setMuted('microphone', false)` and back: the track stays published, the change takes effect at once and nothing is negotiated again. The browser's microphone indicator stays on for the whole call.
2. **Holds, not a flag.** `createPushToTalk()` keeps a set of holds (`key`, `pointer`) and a lock, and calls `setMuted` only when "anything holding?" changes. Pressing Space while the button is held changes nothing, and letting go of one keeps the microphone open until the other is released. The `setMuted` calls run in order, so a quick tap cannot end muted-then-unmuted out of order.
3. **The Space bar.** `keydown` presses and `keyup` releases; repeated `keydown` events from a held key are ignored, and so is Space in a text field (`isTyping()`). `preventDefault()` stops the page from scrolling and a focused button from being clicked.
4. **The button.** `pointerdown` presses and calls `setPointerCapture`, so the button keeps the pointer when a finger or the mouse slides off; `pointerup`, `pointercancel` and `lostpointercapture` release. `touch-action: none` and no context menu keep a long press on a phone from scrolling or opening a menu.
5. **Nothing left open.** `blur` on the window and `visibilitychange` to hidden release every hold: a key-up that happens in another window never reaches the page. The lock is a deliberate choice and stays on.
6. **Who is talking.** `trackMuted` fires on mute and unmute for every publication, yours included; `renderTalking()` reads the microphone publication's `muted` and sets the badge. People who were already in the room are drawn from `room.remoteParticipants` when you join.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `ptt-<room>` that allows the camera and the microphone and nothing else, with a "seat" for reconnecting as the same identity.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **The page decides, not the server.** Anyone can change their own page and stay unmuted. If some people must never be heard, give them a token with `publish: false`, or with `sources` that leave out `microphone`, in `api/token.js`. For a moderator who must silence someone, mute their microphone from your server with the REST API (`participants.mute` in `@purpleume/server`); only the server can lift that mute, and this page shows the reason when `setMuted` is refused with `forbidden`.
- **Tell people what the indicator means.** The browser keeps the microphone open while the track is published, so its indicator is on even while you are muted. The badge on your own tile is what tells you whether the others hear you.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Space does nothing | Click the page outside the form fields first; Space in a text field types a space |
| The microphone closes while you still hold Space | The window lost the focus (a notification, another app); press Space again |
| `The host muted your microphone` | Your server muted the track through the REST API. Only the server can unmute it |
| A long press on a phone selects text or opens a menu | Hold the button itself; the page turns those off for the button only |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of `ptt.js` (holds, repeats, the lock, losing the focus, text fields), of the token function (identity, grants, seats, the request limit), and of `server.mjs` started with a made-up secret. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/).
