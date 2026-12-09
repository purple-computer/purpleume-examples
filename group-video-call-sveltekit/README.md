# Group video meeting (SvelteKit)

The [group-video-call](../group-video-call/) example written as a SvelteKit application. Someone creates a meeting link, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. The pages are Svelte 5 with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc); form actions and a `+server.ts` endpoint mint the tokens with [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server). It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-sveltekit&project-name=group-video-call-sveltekit&repository-name=group-video-call-sveltekit&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20that%20creates%20meeting%20links&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the passcode that creates meetings. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`src/routes/m/[id]/token/+server.ts`](src/routes/m/[id]/token/+server.ts), [`src/lib/server/tokens.ts`](src/lib/server/tokens.ts) | `POST /m/<id>/token`: checks the meeting id and the attendee cookie, then mints a token for the meeting's room with camera, microphone and screen |
| [`src/routes/m/[id]/+page.server.ts`](src/routes/m/[id]/+page.server.ts) | The meeting page's `load` (a 404 for a link this server did not make) and the lobby's form action: the server makes the identity and keeps it with the name in a signed cookie |
| [`src/routes/+page.server.ts`](src/routes/+page.server.ts), [`+page.svelte`](src/routes/+page.svelte) | The start page: a form action that checks the host passcode and makes a meeting link |
| [`src/lib/server/meetings.ts`](src/lib/server/meetings.ts), [`session.ts`](src/lib/server/session.ts), [`config.ts`](src/lib/server/config.ts) | Meeting ids (a random part and a MAC of it, so only this server can make valid links), the signed attendee cookie, and the two settings |
| [`src/lib/components/Lobby.svelte`](src/lib/components/Lobby.svelte) | Camera preview, device menus and the name, posted with `use:enhance` |
| [`src/lib/components/Call.svelte`](src/lib/components/Call.svelte), [`src/lib/meeting.svelte.ts`](src/lib/meeting.svelte.ts) | The grid with pages, the presenter layout, mute, camera, screen share, device menus and leave: a `Meeting` class with runes around `@purpleume/rtc` |
| [`src/lib/active-speaker.svelte.ts`](src/lib/active-speaker.svelte.ts), [`src/lib/speaker.ts`](src/lib/speaker.ts) | The active speaker: Web Audio levels of every microphone, smoothed, with a short delay before the highlight moves |
| [`src/lib/layout.ts`](src/lib/layout.ts), [`src/lib/attach.ts`](src/lib/attach.ts) | Columns and pages of the grid; `{@attach track(t)}`, which attaches a track to its element |
| [`src/env.ts`](src/env.ts) | Declares `PURPLEUME_API_SECRET` and `HOST_PASSCODE` as private variables read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173, type the passcode and press **New meeting**. Open the link, type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back.

`npm run build` writes the Node.js server to `build/`. To run it on your computer with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`: `adapter-node` assumes `https://` and otherwise refuses the forms as cross-site submissions.

### On Render

The [`Dockerfile`](Dockerfile) builds the `adapter-node` server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `group-video-call-sveltekit/render.yaml`. Render asks for the two values, builds the image and checks `GET /healthz`. Nothing is kept in memory between requests, so you can run more than one instance.

## How it works

1. **Meeting links without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up link is a 404 from the page's `load` and from the token endpoint.
2. **Who joins.** Anyone with the link enters a name in the lobby. The form posts to the page's default action, which makes a random identity and keeps it with the meeting id and the name in a signed, HTTP-only cookie. `use:enhance` keeps the page in place, and on success the lobby hands the chosen devices to the call. The browser never picks a room or an identity.
3. **The token.** `POST /m/<id>/token` checks the meeting id and that the cookie is for this meeting, then signs a token locally with `AccessToken.mint`: `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. The call passes the same endpoint to `Room.connect` as `getToken`, so a reconnect that needs a fresh token gets one. The decision is in [`src/lib/server/tokens.ts`](src/lib/server/tokens.ts), with no SvelteKit in it, so the tests call it directly.
4. **The secrets.** `src/env.ts` declares both values, and server files import them from `$app/env/private`. SvelteKit refuses to build if code that runs in the browser imports that module, and it reads the values when the server starts, so neither the build nor the image contains them.
5. **Browser only.** The call component starts the meeting in `onMount`, which runs in the browser alone, and leaves in its cleanup, so **Leave**, the back button and any link away end the call. `Meeting` keeps the SDK's `Room` in a plain private field, out of Svelte's proxies, and a `$state` counter that SDK events increase makes the `$derived` lists (participants, the shared screen, your own state) read the room again. Each tile passes its track through a `$derived`, which changes only when the track does, so `{@attach}` does not detach and attach the same track on every event.
6. **The lobby.** Before joining, the page previews the camera with `getUserMedia` in an `$effect` and lists the devices. The chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })` once the room is connected. In the call, the `devicesChanged` event keeps the device menus up to date when a headset or webcam is plugged in or removed. Choosing another device unpublishes the track and publishes one from the new device.
7. **The grid.** You come first, then everyone else. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages. Simulcast is on for cameras, so each viewer receives the layer that fits its bandwidth.
8. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second the page reads the levels, and [`src/lib/speaker.ts`](src/lib/speaker.ts) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
9. **Screen share.** **Share screen** calls `publishScreen()` from the click, which opens the browser's picker. While a screen track is in the room, everyone gets the presenter layout. The button is disabled for others while someone shares; when the presenter stops from the browser's own bar, the SDK unpublishes the track and the grid comes back.
10. **Connection.** Each tile has a dot from `connectionQuality`. While the SDK restores a lost connection the page shows a banner, a browser that blocks autoplay gets a **Turn on the sound** button (`resumePlayback()`), and `limit_exceeded` (the room is full for your plan) becomes a sentence instead of a code.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token endpoint.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound. To play a video with sound, play it on your microphone or send a link.
- **Limits.** Add rate limiting in front of the token endpoint and the start page's action, and set a spending limit in the dashboard.
- **The secrets.** Keep both values private in `src/env.ts`. Do not mark them `public`, and do not use `$app/env/public` for them.
- **HTTPS.** Browsers allow the camera, microphone and screen sharing only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| The meeting page is a 404 | The link is incomplete, or it was made with another API key |
| `enter your name for this meeting` | The browser joined another meeting since; reload the page and join again |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address, or `PROTOCOL_HEADER` and `HOST_HEADER` |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `Allow the camera and microphone` | Allow them (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of meeting ids (a changed or made-up id names no room), of the token decision (the room, identity, lifetime and grants, and no token without the cookie, with a forged cookie or with the cookie of another meeting), of the grid's columns and pages, and of the active speaker rules. [`test/routes.test.ts`](test/routes.test.ts) calls the form actions, the page's `load` and the endpoints the way SvelteKit calls them: the host passcode, the 404 for a made-up link, the HTTP-only cookie, the token and its grants, the 500 for a missing setting, and `/healthz`. No request goes to purpleUMe. `npm run typecheck` runs `svelte-check`.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
