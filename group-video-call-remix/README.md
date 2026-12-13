# Group video meeting in Remix (React Router)

A meeting app in React Router framework mode. Someone creates a meeting link, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react). It needs no database. The same app in Next.js is [`group-video-call`](../group-video-call/).

Remix 2 continued as React Router: its framework mode is what the Remix team recommends for new React apps, and Remix 2 apps upgrade to it. This example uses React Router 8 in framework mode.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-remix&project-name=group-video-call-remix&repository-name=group-video-call-remix&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20that%20creates%20meeting%20links&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the passcode that creates meetings. On Vercel, the loaders and actions run as functions. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/routes/api.meetings.token.ts`](app/routes/api.meetings.token.ts) | `POST /api/meetings/:id/token`: a resource route that checks the meeting id and the attendee's session, then mints a token for the meeting's room with camera, microphone and screen |
| [`app/routes/meeting.tsx`](app/routes/meeting.tsx) | `/m/:id`: the loader turns away a made-up link; the action is the lobby's **Join**, which makes the identity and keeps it in the session cookie |
| [`app/routes/home.tsx`](app/routes/home.tsx) | `/`: the action checks the host passcode and makes a meeting id |
| [`app/meeting.tsx`](app/meeting.tsx) | The lobby, the grid with pages, the presenter layout, mute, camera, screen share, device menus and leave |
| [`app/lib/meetings.server.ts`](app/lib/meetings.server.ts) | Meeting ids: a random part and a MAC of it, so only this server can make valid links |
| [`app/lib/session.server.ts`](app/lib/session.server.ts) | The attendee in a signed cookie session (`createCookieSessionStorage`), in place of your sign-in |
| [`app/lib/active-speaker.ts`](app/lib/active-speaker.ts), [`app/lib/speaker.ts`](app/lib/speaker.ts) | The active speaker: Web Audio levels of every microphone, smoothed, with a short delay before the highlight moves |
| [`app/lib/layout.ts`](app/lib/layout.ts) | Columns and pages of the grid |
| [`app/routes/healthz.ts`](app/routes/healthz.ts) | `GET /healthz` for the platform's health check |
| [`server.mjs`](server.mjs) | The production server: the static files and React Router, behind a proxy that ends HTTPS |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-remix
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and press **New meeting**. Open the link, type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back. `npm run build` and `npm start` run the production server on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `group-video-call-remix/render.yaml`. Render asks for the two values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Meeting links without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`; `PURPLEUME_ROOM_PREFIX` changes the start when several apps share one project. Only this server can make an id that passes the check, so a made-up link is a 404 from the meeting route's loader and from the token route.
2. **Who joins.** Anyone with the link enters a name. The lobby posts it with `useFetcher` to the meeting route's action, which makes a random identity and keeps it with the meeting id and the name in a signed, HTTP-only cookie session. The browser never picks a room or an identity.
3. **The token.** `POST /api/meetings/:id/token` is a resource route. Its action checks the meeting id and that the session is for this meeting, then signs a token locally with `AccessToken.mint`: `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. `RoomProvider` calls it through `getToken` to join and again when a reconnect needs a fresh token.
4. **The server boundary.** The secret is read only in `.server.ts` modules. React Router keeps them out of the browser bundle and stops the build if browser code imports one.
5. **Revalidation.** React Router runs loaders again after any action on the page. `shouldRevalidate` on the meeting route skips that while the meeting stays the same, so joining never reloads the page under the call.
6. **The lobby.** Before joining, the page previews the camera with `getUserMedia` and lists the devices. The chosen ids go to `useCamera().start({ deviceId })` and `useMicrophone().start({ deviceId })` once the room is connected. In the call, `useMediaDevices` keeps the device menus up to date when a headset or webcam is plugged in or removed.
7. **The grid.** `useParticipants()` gives everyone, you first. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages. Simulcast is on for cameras, so each viewer receives the layer that fits its bandwidth.
8. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second the page reads the levels, and [`app/lib/speaker.ts`](app/lib/speaker.ts) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
9. **Screen share.** **Share screen** calls `useScreenShare().toggle()` from the click, which opens the browser's picker. While a screen track is in the room (`useTracks({ sources: ['screen'] })`), everyone gets the presenter layout. The button is disabled for others while someone shares.
10. **Leaving.** **Leave** disconnects; `onDisconnected` gets `client_initiated` and the page goes back to the lobby. Each tile has a dot from `connectionQuality`, and while the SDK restores a lost connection the page shows a banner.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **The cookie key.** The session cookie is signed with a key derived from the API key secret, so the example needs one secret. In your app, use a session secret of your own.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `VITE_`. Vite puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `404 No such meeting` | The link is incomplete, or it was made with another API key |
| `enter your name for this meeting first` | The browser joined another meeting since; reload the page and join again |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm run typecheck
npm test
```

runs the tests of meeting ids (a changed or made-up id names no room), of the actions and the loader (the host passcode, the name, the token's room, identity, lifetime and grants, and no token without the session, with a forged cookie or with the session of another meeting), of the grid's columns and pages, and of the active speaker rules. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
