# Live broadcast with audience participation

A host goes live from the browser or from OBS, and viewers watch. A viewer can raise a hand; the host brings them on stage, where they are on camera for everyone, and sends them back to the audience afterwards. purpleUMe checks the video of the host and of everyone on stage, and blurs or hides what it flags.

**Status:** This example has not yet been tested on Vercel and Upstash. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel と Upstash での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 41 hours a month of a broadcast to 24 viewers during the beta** (25 people, the host's video moderated), or about 33 hours with one guest on stage; after the beta, the free allowance alone covers about 20 hours, or 16 with a guest. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: that many hours of broadcast, half with a guest on stage. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-stage&project-name=live-stage&repository-name=live-stage&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the stage, and asks for two values: your API key secret, and the passcode the host signs in with.

| File | What it does |
| --- | --- |
| [`app/watch.tsx`](app/watch.tsx) | The viewer's page: watching, raising a hand, and joining again on stage and back, with `@purpleume/rtc` |
| [`app/host/console.tsx`](app/host/console.tsx) | The host's page at `/host`: sign-in, going live, the OBS settings, raised hands and the stage |
| [`app/stage-view.tsx`](app/stage-view.tsx) | The video tiles, with what moderation is doing to each |
| [`lib/server.ts`](lib/server.ts) | The tokens: view-only for viewers, publishing for the host and the guests on stage |
| [`app/api/host/bring/route.ts`](app/api/host/bring/route.ts), [`app/api/host/send-back/route.ts`](app/api/host/send-back/route.ts) | Bring a viewer on stage, send a guest back |
| [`lib/memory-store.ts`](lib/memory-store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | Raised hands and the stage: in memory on your computer, in Redis when it is deployed |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-stage
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters for `HOST_PASSCODE`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/host, sign in with the passcode and click **Go live with camera**.
5. Open http://localhost:3000 in a private window, type a name and click **Watch**. Click **Raise hand**. On the host's page, click **Bring on stage**: the viewer's camera comes on and everyone sees them. **Send back** returns them to the audience.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same viewer; open more viewers in other browsers or private windows.

On your computer the stage is kept in memory, so it is empty again when the server restarts. Nothing else is needed.

## How it works

1. **One room.** Everyone joins the room `live-stage`. The server decides the room, the identity and what each token allows; the browser never sends any of them.
2. **The host** signs in with the passcode at `/host`. The server checks it and sets a signed cookie for 12 hours; only with that cookie does it give out the host's token, which may publish a camera and a microphone.
3. **Viewers** get a random id in a cookie, and a token with `grants: { publish: false, subscribe: true, sources: [] }`. They can watch, and nothing they send is accepted.
4. **Raise hand.** The page tells `/api/hand`, and from then on asks `/api/me` every 2 seconds. A hand whose page stops asking for 20 seconds disappears from the host's list. The host's page reads the list every 2 seconds.
5. **Bring on stage.** A participant's grants cannot be changed while they are connected: a token's grants are fixed when they join, and there is no API that changes them during the session. So the server marks the viewer as on stage, and their page, on its next question, leaves the room, asks `/api/token` for a new token that can publish, and joins again with it. Each turn on stage has its own identity (`<viewer id>.stage-<random>`). The stage takes three guests at a time.
6. **Send back.** The server marks the guest as back in the audience, then removes their stage identity from the room with `participants.remove(..., { ban: true })`. The page sees that it was removed, asks for a token again, gets a view-only one and joins again to watch. The ban keeps the stage identity out of the room until its token expires, so a stage token the page still holds cannot put the guest back on stage. A guest can also click **Leave the stage**.
7. **Moderation.** The tokens of the host, of the OBS broadcast and of the guests on stage turn moderation on for that participant's video (`moderation: true`), whatever the project's default is. Viewers publish nothing, so there is nothing to check. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, the person's own preview included, and the tile says so. A guest removed by a moderation `disconnect` action goes back to the audience. While your account's moderation is paused, the page says that video is not being checked.
8. **Limits.** Every endpoint counts requests per viewer and per IP address, and the host's sign-in allows 10 attempts per IP address in 10 minutes.

Raised hands travel through the store, not through the room: the server decides who is on stage, so it has to know. With hundreds of hands up at once, you could tell each viewer with [messages](https://purpleume.com/docs/messages/) (`rooms.sendMessage` with `to`) instead of having their pages ask.

## Broadcast from OBS

The host can go live from OBS Studio over WHIP instead of the camera in the browser. On the host's page, click **Broadcast from OBS**: the server makes a token for the identity `studio` that may publish, valid for 4 hours, and the page shows it with the address. In OBS, open **Settings > Stream**, choose the service **WHIP**, and enter the address as **Server** and the token as **Bearer Token**. Stop the camera on the host's page first, or both will be on stage.

The token is the stream key: OBS uses the same one every time it connects, so it lasts the whole broadcast instead of 10 minutes. Treat it like a password. For the encoder settings, see the [obs-broadcast](../obs-broadcast/) example and [WHIP](https://purpleume.com/docs/whip/).

## Before you go live

This example shows the mechanics. Running a public broadcast where viewers come on camera is your responsibility:

- **Sign-in.** One shared passcode is a stand-in. Use your own sign-in for the host, and decide in `isHost()` in [`lib/server.ts`](lib/server.ts) who may host.
- **Viewers.** Anyone with the address can watch, on your bill. If your broadcast is not for everyone, check who may watch in [`app/api/join/route.ts`](app/api/join/route.ts) and [`app/api/token/route.ts`](app/api/token/route.ts).
- **Terms and consent.** A guest on stage is seen by every viewer. Write terms for your viewers, and tell guests before their camera comes on.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the host's and the guests' video keeps flowing to every viewer unchecked; with `closed`, the server holds it back until moderation resumes, and the stage goes dark. The page shows a notice meanwhile. Choose the fail mode before you invite guests on stage, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example blurs or hides flagged video and leaves the rest to the host. Add a [webhook](https://purpleume.com/docs/webhooks/) for `moderation.flagged` if your service should send a guest back or remove the host by itself.
- **Room size.** Every viewer is a participant. The number of people in a room [depends on your plan](https://purpleume.com/docs/concepts/).
- **Spending limit.** Set a spending limit in the dashboard, so that a crowd of viewers cannot run up your bill.
- **IP addresses.** On Vercel the visitor's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secrets.** Do not give `PURPLEUME_API_SECRET` or `HOST_PASSCODE` a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set HOST_PASSCODE` | Create `.env.local` with both and restart, or add them to the project's environment variables |
| `HOST_PASSCODE must be at least 12 characters` | Choose a longer passcode |
| `Add an Upstash Redis database` | On Vercel the stage needs Redis: add Upstash under Storage in the project, and deploy again |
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

runs the tests of the in-memory stage: raising and lowering hands, bringing on stage, the size of the stage, sending back and the request limits.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [WHIP](https://purpleume.com/docs/whip/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
