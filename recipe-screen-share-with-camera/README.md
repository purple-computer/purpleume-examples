# Camera and shared screen side by side, in plain JavaScript

A call page where a presenter shares a screen and keeps their camera on. Every viewer's page puts the shared screen large on the left and the presenter's camera in a column beside it; the other cameras move into a strip below. One screen at a time: while someone presents, the others' **Share screen** button is disabled. Who may present is decided by the token server. One HTML file with no build step, a small layout module, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top, and a moderated screen share counts as one more video. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-screen-share-with-camera&project-name=recipe-screen-share-with-camera&repository-name=recipe-screen-share-with-camera&env=PURPLEUME_API_SECRET,PRESENTER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20presenters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the presenters' passcode. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, publishes camera and microphone, the **Share screen** button, and the two layouts |
| [`public/layout.js`](public/layout.js) | Who presents (the participant with a `screen` publication), where each camera tile goes, and the state of the Share button |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the presenters' passcode, limits requests per IP address, and signs a token whose sources include `screen` for presenters only |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, and a desktop browser (phones generally cannot share their screen from a web page).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-screen-share-with-camera
   npm install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `PRESENTER_PASSCODE`. Then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private). In the first, type the passcode before **Join**; in the second, leave it empty. Click **Share screen** in the first and watch the second switch to the screen with the presenter's camera beside it.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-screen-share-with-camera/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `PRESENTER_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Two video tracks from one participant.** Everyone publishes the camera and the microphone after joining. A presenter's click calls `publishScreen({ contentHint: 'detail' })` inside the handler (browsers open the picker only from a user gesture) and leaves the camera published, so viewers get both.
2. **The layout comes from the room.** `render()` asks `presenterOf` for the participant that has a `screen` publication, reading `room.localParticipant` and `room.remoteParticipants`. The presenter's camera tile is moved into `#side`, the other tiles into `#grid`, and the class `presenting` switches the CSS grid. Tiles are moved, not recreated, so their videos keep playing.
3. **Placing tracks.** `trackSubscribed` sends a `screen` track to `#screen` and a camera to its participant's tile; `trackPublished`, `trackUnpublished`, `participantJoined` and `participantLeft` call `render()` again. When the presenter ends sharing from the browser's own bar, the SDK unpublishes the track and `trackUnpublished` fires for the local publication.
4. **One screen at a time.** The Share button is disabled while someone else presents. If two people click in the same moment, every page picks the same presenter (the first identity in sort order), and the other page unpublishes its screen.
5. **Presenters are decided on the server.** A presenter's token allows `sources: ['camera', 'microphone', 'screen']`, everyone else's `['camera', 'microphone']`. An attendee who edits the page and calls `publishScreen()` gets `forbidden`. The token also carries a "seat" so a reconnect keeps the role.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who presents.** A shared passcode is a stand-in. In your application, take the role from the signed-in user in `api/token.js`, and take the identity from your user id.
- **Sound.** The shared screen carries video only. A presenter who plays a video with sound is heard only through their microphone; the page says so next to the button.
- **Layout on phones.** Below 700 pixels the camera goes under the screen.
- **Legibility.** Screen shares are sent as one encoding tuned for sharp text. Sharing one window instead of a large monitor keeps text readable for viewers on slower links.
- **The request limit.** It is counted in memory, per instance on Vercel, and also slows down passcode guessing. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `passcode: not the presenters' passcode` | Type the passcode exactly, or leave the field empty to join as an attendee. With `PRESENTER_PASSCODE` unset or shorter than 12 characters, nobody can present |
| No **Share screen** button | You joined without the passcode, or the browser cannot capture the screen (most phones) |
| **Someone is presenting** (disabled) | Another participant is sharing; it becomes **Share screen** again when they stop |
| `Someone else started presenting first.` | Two people clicked at once; the other one kept the stage |
| The shared screen is black on macOS | Allow the browser under System Settings > Privacy & Security > Screen Recording, then restart it |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |

## Test

```sh
npm test
```

runs the tests of the layout (who presents, where each tile goes, the same presenter on every page when two share at once, the Share button), of the token function (screen only with the right passcode, seats that keep the role and cannot be edited, the room and name checks, the request limit) and of `server.mjs`. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/#screen-share), [server SDKs](https://purpleume.com/docs/server-sdks/).
