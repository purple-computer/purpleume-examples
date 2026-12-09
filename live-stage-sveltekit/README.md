# Live broadcast with audience participation (SvelteKit)

The [live-stage](../live-stage/) example written as a SvelteKit application. A host goes live from the browser or from OBS, and viewers watch. A viewer can raise a hand; the host brings them on stage, where they are on camera for everyone, and sends them back to the audience afterwards. purpleUMe checks the video of the host and of everyone on stage, and blurs or hides what it flags.

**On the Pro plan, the free allowance and the beta credit cover about 41 hours a month of a broadcast to 24 viewers during the beta** (25 people, the host's video moderated), or about 33 hours with one guest on stage; after the beta, the free allowance alone covers about 20 hours, or 16 with a guest. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: that many hours of broadcast, half with a guest on stage. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-stage-sveltekit&project-name=live-stage-sveltekit&repository-name=live-stage-sveltekit&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the stage, and asks for two values: your API key secret, and the passcode the host signs in with. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server.

| File | What it does |
| --- | --- |
| [`src/routes/+page.svelte`](src/routes/+page.svelte), [`src/lib/watch.svelte.ts`](src/lib/watch.svelte.ts) | The viewer's page: watching, raising a hand, and joining again on stage and back, with `@purpleume/rtc` |
| [`src/routes/host/+page.svelte`](src/routes/host/+page.svelte), [`+page.server.ts`](src/routes/host/+page.server.ts), [`src/lib/host.svelte.ts`](src/lib/host.svelte.ts) | The host's page at `/host`: the sign-in (form actions), going live, the OBS settings, raised hands and the stage |
| [`src/lib/components/StageGrid.svelte`](src/lib/components/StageGrid.svelte), [`StageTile.svelte`](src/lib/components/StageTile.svelte), [`src/lib/stage-view.ts`](src/lib/stage-view.ts) | The video tiles, with what moderation is doing to each |
| [`src/lib/server/tokens.ts`](src/lib/server/tokens.ts) | The tokens: view-only for viewers, publishing for the host, the OBS broadcast and the guests on stage |
| [`src/routes/api/`](src/routes/api/) | The `+server.ts` endpoints: join, token, hand, me, leave-stage, and under `host/` stage, token, whip, bring and send-back |
| [`src/lib/server/stage.ts`](src/lib/server/stage.ts) | Send a guest back: the store first, then `participants.remove` with `ban` |
| [`src/lib/server/live-stage.ts`](src/lib/server/live-stage.ts), [`session.ts`](src/lib/server/session.ts) | Shared by the endpoints: the settings, the viewer's cookie, the host's sign-in, limits |
| [`src/lib/server/memory-store.ts`](src/lib/server/memory-store.ts), [`redis-store.ts`](src/lib/server/redis-store.ts) | Raised hands and the stage: in memory in one server process, in Redis on Vercel |
| [`src/env.ts`](src/env.ts) | Declares the settings as private variables, read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-stage-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters for `HOST_PASSCODE`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173/host, sign in with the passcode and click **Go live with camera**.
5. Open http://localhost:5173 in a private window, type a name and click **Watch**. Click **Raise hand**. On the host's page, click **Bring on stage**: the viewer's camera comes on and everyone sees them. **Send back** returns them to the audience.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same viewer; open more viewers in other browsers or private windows.

On your computer the stage is kept in memory, so it is empty again when the server restarts. Nothing else is needed.

`npm run build` writes the Node.js server to `build/`. To run it on your computer with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`: `adapter-node` assumes `https://` and otherwise refuses the host's sign-in form as a cross-site submission.

## How it works

1. **One room.** Everyone joins the room `live-stage` (or `ROOM_NAME`). The server decides the room, the identity and what each token allows; the browser never sends any of them.
2. **The host** signs in with the passcode at `/host`. The sign-in is a form action in [`src/routes/host/+page.server.ts`](src/routes/host/+page.server.ts): it checks the passcode and sets a signed, `httpOnly` cookie for 12 hours, and the page's `load` tells the page whether the cookie is valid. Every endpoint under `/api/host` checks the cookie again, and only with it does the server give out the host's token, which may publish a camera and a microphone.
3. **Viewers** get a random id in a cookie, and a token with `grants: { publish: false, subscribe: true, sources: [] }`. They can watch, and nothing they send is accepted.
4. **Raise hand.** The page tells `/api/hand`, and from then on asks `/api/me` every 2 seconds. A hand whose page stops asking for 20 seconds disappears from the host's list. The host's page reads the list every 2 seconds.
5. **Bring on stage.** A token's grants are fixed when its participant joins, and no API changes them during the session. So the server marks the viewer as on stage, and their page, on its next question, leaves the room, asks `/api/token` for a new token that can publish, and joins again with it. Each turn on stage has its own identity (`<viewer id>.stage-<random>`). The stage takes three guests at a time.
6. **Send back.** The server marks the guest as back in the audience, then removes their stage identity from the room with `participants.remove(..., { ban: true })`. The page sees that it was removed, asks for a token again, gets a view-only one and joins again to watch. The ban keeps the stage identity out of the room until its token expires, so a stage token the page still holds cannot put the guest back on stage. A guest can also click **Leave the stage**.
7. **Moderation.** The tokens of the host, of the OBS broadcast and of the guests on stage turn moderation on for that participant's video (`moderation: true`), whatever the project's default is. Viewers publish nothing, so there is nothing to check. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, the person's own preview included, and the tile says so. A guest removed by a moderation `disconnect` action goes back to the audience. While your account's moderation is paused, the page says that video is not being checked.
8. **Limits.** Every endpoint counts requests per viewer and per IP address, and the host's sign-in allows 10 attempts per IP address in 10 minutes.
9. **The secrets.** [`src/env.ts`](src/env.ts) declares the settings, and server files import them from `$app/env/private`. SvelteKit refuses to build if code that runs in the browser imports that module, and it reads the values when the server starts, so neither the build nor the image contains them.

Raised hands travel through the store, not through the room: the server decides who is on stage, so it has to know. With hundreds of hands up at once, you could tell each viewer with [messages](https://purpleume.com/docs/messages/) (`rooms.sendMessage` with `to`) instead of having their pages ask.

The SDK's `Room` changes in place, so `Watch` and `Host` keep it in a plain private field, never in `$state`, and count its events in a `$state` number that the page reads; Svelte never wraps the SDK's objects in proxies. Each tile reads its track through a `$derived`, which changes only when the track itself changes, so `{@attach track(...)}` does not detach and attach the video on every room event. The pages render on the server too; the room is joined only from a click or from `onMount`, in the browser.

## Broadcast from OBS

The host can go live from OBS Studio over WHIP instead of the camera in the browser. On the host's page, click **Broadcast from OBS**: the server makes a token for the identity `studio` that may publish, valid for 4 hours, and the page shows it with the address. In OBS, open **Settings > Stream**, choose the service **WHIP**, and enter the address as **Server** and the token as **Bearer Token**. Stop the camera on the host's page first, or both will be on stage.

The token is the stream key: OBS uses the same one every time it connects, so it lasts the whole broadcast instead of 10 minutes. Treat it like a password. For the encoder settings, see the [obs-broadcast](../obs-broadcast/) example and [WHIP](https://purpleume.com/docs/whip/).

## Deploy it

- **Vercel.** The button above. Each request can run in a new instance there, so the stage must be in Redis: the endpoints answer `Add an Upstash Redis database` without it on Vercel.
- **Render, or any container host.** The [`Dockerfile`](Dockerfile) builds the `adapter-node` server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. On Render: **New > Blueprint**, pick your copy of this repository, and set the Blueprint path to `live-stage-sveltekit/render.yaml`. One instance keeps the stage in memory; to run more, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

## Before you go live

This example shows the mechanics. Running a public broadcast where viewers come on camera is your responsibility:

- **Sign-in.** One shared passcode is a stand-in. Use your own sign-in for the host (Auth.js or your own session), and decide in `isHost()` in [`src/lib/server/live-stage.ts`](src/lib/server/live-stage.ts) who may host. Keep the check in the endpoints: the page's `load` only decides what the page shows.
- **Viewers.** Anyone with the address can watch, on your bill. If your broadcast is not for everyone, check who may watch in [`src/routes/api/join/+server.ts`](src/routes/api/join/+server.ts) and [`src/routes/api/token/+server.ts`](src/routes/api/token/+server.ts).
- **Terms and consent.** A guest on stage is seen by every viewer. Write terms for your viewers, and tell guests before their camera comes on.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the host's and the guests' video keeps flowing to every viewer unchecked; with `closed`, the server holds it back until moderation resumes, and the stage goes dark. The page shows a notice meanwhile. Choose the fail mode before you invite guests on stage, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example blurs or hides flagged video and leaves the rest to the host. Add a [webhook](https://purpleume.com/docs/webhooks/) for `moderation.flagged` if your service should send a guest back or remove the host by itself.
- **Room size.** Every viewer is a participant. The number of people in a room [depends on your plan](https://purpleume.com/docs/concepts/).
- **Spending limit.** Set a spending limit in the dashboard, so that a crowd of viewers cannot run up your bill.
- **IP addresses.** The visitor's address comes from `X-Forwarded-For`, which Vercel and Render set. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **The secrets.** Keep the settings private in `src/env.ts`. Do not mark them `public`, and do not use `$app/env/public` for them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set HOST_PASSCODE` | Create `.env` with both and restart, or add them to the project's environment variables |
| `HOST_PASSCODE must be at least 12 characters` | Choose a longer passcode |
| `Add an Upstash Redis database` | On Vercel the stage needs Redis: add Upstash under Storage in the project, and deploy again |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address, or `PROTOCOL_HEADER` and `HOST_HEADER` |
| "Waiting for the host to go live" | The host has not clicked **Go live with camera**, or OBS is not streaming |
| The raised hand does not appear on the host's page | The viewer's page must stay open. Two tabs of the same window are the same viewer |
| `that hand is no longer up` | The viewer lowered the hand or closed the page |
| `the stage is full` | Send a guest back first; the stage takes three |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the in-memory stage (raising and lowering hands, bringing on stage, the size of the stage, sending back, the request limits), the host's cookie, the tokens, sending back with a stand-in for purpleUMe's REST API, and the endpoints, the host page's `load` and its form actions, called the way SvelteKit calls them. They need no purpleUMe account. `npm run typecheck` runs `svelte-check`.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [WHIP](https://purpleume.com/docs/whip/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
