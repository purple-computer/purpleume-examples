# Group video meeting (Nuxt)

The [group-video-call](../group-video-call/) example written as a Nuxt application. Someone creates a meeting link, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. The pages are Vue with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc); Nitro server routes mint the tokens with [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server). It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-nuxt&project-name=group-video-call-nuxt&repository-name=group-video-call-nuxt&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20that%20creates%20meeting%20links&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the passcode that creates meetings. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`server/api/meetings/[id]/token.post.ts`](server/api/meetings/[id]/token.post.ts), [`server/lib/tokens.ts`](server/lib/tokens.ts) | Checks the meeting id and the attendee cookie, then mints a token for the meeting's room with camera, microphone and screen |
| [`server/api/meetings/[id]/join.post.ts`](server/api/meetings/[id]/join.post.ts) | The name from the lobby; the server makes the identity and keeps it in a signed cookie |
| [`server/api/meetings.post.ts`](server/api/meetings.post.ts) | Checks the host passcode and makes a meeting id |
| [`server/lib/meetings.ts`](server/lib/meetings.ts), [`server/lib/session.ts`](server/lib/session.ts) | Meeting ids (a random part and a MAC of it, so only this server can make valid links) and the signed attendee cookie |
| [`server/utils/meeting.ts`](server/utils/meeting.ts) | Shared by the routes: the private runtime config, the cookie, the error answers |
| [`app/pages/m/[id].vue`](app/pages/m/[id].vue) | The meeting page: a 404 for a link this server did not make, then the lobby, then the call |
| [`app/components/MeetingLobby.client.vue`](app/components/MeetingLobby.client.vue) | Camera preview, device menus and the name; rendered in the browser only |
| [`app/components/MeetingCall.client.vue`](app/components/MeetingCall.client.vue), [`app/composables/useMeeting.ts`](app/composables/useMeeting.ts) | The grid with pages, the presenter layout, mute, camera, screen share, device menus and leave, with `@purpleume/rtc` |
| [`app/composables/useActiveSpeaker.ts`](app/composables/useActiveSpeaker.ts), [`app/utils/speaker.ts`](app/utils/speaker.ts) | The active speaker: Web Audio levels of every microphone, smoothed, with a short delay before the highlight moves |
| [`app/utils/layout.ts`](app/utils/layout.ts) | Columns and pages of the grid |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Node.js server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-nuxt
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and press **New meeting**. Open the link, type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

The [`Dockerfile`](Dockerfile) builds the Nuxt server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `group-video-call-nuxt/render.yaml`. Render asks for the two values, builds the image and checks `GET /healthz`. Nothing is kept in memory between requests, so you can run more than one instance.

## How it works

1. **Meeting links without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up link is a 404 on the page (`GET /api/meetings/<id>`, called by `useFetch` during server rendering) and on the token route.
2. **Who joins.** Anyone with the link enters a name. `POST /api/meetings/<id>/join` makes a random identity and keeps it with the meeting id and the name in a signed, HTTP-only cookie. The browser never picks a room or an identity.
3. **The token.** `POST /api/meetings/<id>/token` checks the meeting id and that the cookie is for this meeting, then signs a token locally with `AccessToken.mint`: `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. The page passes the same route to `Room.connect` as `getToken`, so a reconnect that needs a fresh token gets one. The decision is in [`server/lib/tokens.ts`](server/lib/tokens.ts), with no h3 in it, so the tests call it directly.
4. **Browser only.** The lobby and the call are `.client.vue` components: Nuxt renders the page shell on the server and loads `@purpleume/rtc` only in the browser. The `Room` is kept in a `shallowRef`, out of Vue's deep reactivity, and a counter that SDK events increase makes the computed lists (participants, the shared screen, your own state) read the room again.
5. **The lobby.** Before joining, the page previews the camera with `getUserMedia` and lists the devices. The chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })` once the room is connected. In the call, the `devicesChanged` event keeps the device menus up to date when a headset or webcam is plugged in or removed. Choosing another device unpublishes the track and publishes one from the new device.
6. **The grid.** You come first, then everyone else. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages. Simulcast is on for cameras, so each viewer receives the layer that fits its bandwidth.
7. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second the page reads the levels, and [`app/utils/speaker.ts`](app/utils/speaker.ts) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
8. **Screen share.** **Share screen** calls `publishScreen()` from the click, which opens the browser's picker. While a screen track is in the room, everyone gets the presenter layout. The button is disabled for others while someone shares; when the presenter stops from the browser's own bar, the SDK unpublishes the track and the grid comes back.
9. **Connection.** Each tile has a dot from `connectionQuality`. While the SDK restores a lost connection the page shows a banner, a browser that blocks autoplay gets a **Turn on the sound** button (`resumePlayback()`), and `limit_exceeded` (the room is full for your plan) becomes a sentence instead of a code.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound. To play a video with sound, play it on your microphone or send a link.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** The secrets are in the private part of `runtimeConfig` in [`nuxt.config.ts`](nuxt.config.ts), which only server code can read. Do not put them under `public`, and do not give them a name that starts with `NUXT_PUBLIC_`: Nuxt sends those values to the browser.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| The meeting page is a 404 | The link is incomplete, or it was made with another API key |
| `enter your name for this meeting` | The browser joined another meeting since; reload the page and join again |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of meeting ids (a changed or made-up id names no room), of the token decision (the room, identity, lifetime and grants, and no token without the cookie, with a forged cookie or with the cookie of another meeting), of the grid's columns and pages, and of the active speaker rules. [`test/api.test.ts`](test/api.test.ts) builds the app with `@nuxt/test-utils` and calls the routes over HTTP: the pages, `/healthz`, the host passcode, the 404 page, the HTTP-only cookie and the token. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
