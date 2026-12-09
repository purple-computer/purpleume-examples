# Group video meeting in Angular

The [group video meeting](../group-video-call) rewritten as an Angular app with standalone components and signals. Someone creates a meeting link, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. One injectable [`MeetingService`](src/app/meeting.service.ts) owns the purpleUMe room and turns its events into signals; small functions next to the app make meeting links and sign the tokens. It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-angular&project-name=group-video-call-angular&repository-name=group-video-call-angular&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20that%20creates%20meeting%20links&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the passcode that creates meetings. On Vercel, `ng build` writes the app to static files, the files in `api/` run as functions, and [`vercel.json`](vercel.json) names the output folder and sends `/m/<id>` to `index.html`. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`api/meetings/[id]/token.js`](api/meetings/[id]/token.js) | `POST`: checks the meeting id and the attendee cookie, then mints a token for the meeting's room with camera, microphone and screen |
| [`api/meetings/[id]/join.js`](api/meetings/[id]/join.js) | `POST`: the name from the lobby; the server makes the identity and keeps it in a signed cookie |
| [`api/meetings.js`](api/meetings.js) | `POST`: checks the host passcode and makes a meeting id |
| [`api/_lib.js`](api/_lib.js) | Meeting ids (a random part and a MAC of it), the signed cookie, the passcode check and the token signer |
| [`src/app/meeting.service.ts`](src/app/meeting.service.ts) | Connects with `@purpleume/rtc`, publishes the camera and microphone, shares the screen, switches devices, and keeps tiles, the shared screen and the speaker in signals |
| [`src/app/meeting.ts`](src/app/meeting.ts), [`src/app/tile.ts`](src/app/tile.ts) | The meeting view: provides `MeetingService`, shows the lobby, then the grid with pages or the presenter layout, and the controls |
| [`src/app/lobby.ts`](src/app/lobby.ts) | Name, camera and microphone with a preview, before joining |
| [`src/app/speaker-meter.ts`](src/app/speaker-meter.ts), [`src/app/speaker.ts`](src/app/speaker.ts) | The active speaker: Web Audio levels of every microphone, smoothed, with a short delay before the highlight moves |
| [`src/app/layout.ts`](src/app/layout.ts) | Columns and pages of the grid |
| [`src/app/attach-track.directive.ts`](src/app/attach-track.directive.ts) | `[appAttachTrack]`: attaches a track to its `<video>` or `<audio>` and detaches it when the track changes or the element goes |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same functions, and the built app |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-angular
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the functions and `ng serve` together:

   ```sh
   npm run dev
   ```

4. Open http://localhost:4200, type the passcode and press **New meeting**. Open the link, type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back. `npm run build` writes the app to `dist/app/browser`, and `npm start` serves it with the functions on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `group-video-call-angular/render.yaml`. Render asks for the two values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Meeting links without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up link gets `no such meeting` from the join and token functions.
2. **Routes.** `/` creates a meeting; `/m/:id` is loaded lazily with `loadComponent`, and `withComponentInputBinding()` hands the `:id` parameter to `MeetingComponent` as a signal input.
3. **Who joins.** Anyone with the link enters a name in the lobby. `POST /api/meetings/<id>/join` makes a random identity and keeps it with the meeting id and the name in a signed, HTTP-only cookie. The browser never picks a room or an identity.
4. **The token.** `POST /api/meetings/<id>/token` checks the meeting id and that the cookie is for this meeting, then signs a token locally with `AccessToken.mint`: `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. `MeetingService` calls it with `HttpClient` to join, and passes the same call as `getToken`, so the SDK fetches a fresh token when a reconnect needs one.
5. **One service per meeting.** `MeetingComponent` lists `MeetingService` in its own `providers`, so every meeting view gets a new instance, and `DestroyRef.onDestroy` leaves the room when the view goes. On every participant, track and quality event the service sets `tiles` to a new array, and the templates update from SDK callbacks without zone.js.
6. **The lobby.** Before joining, the lobby previews the camera with `getUserMedia` in an `effect` that restarts when another device is picked. The chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })` once the room is connected. In the call, the device menus are refreshed on the SDK's `devicesChanged` event, and picking a device unpublishes the track and publishes it from the new one.
7. **The grid.** The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages, all from `computed()` signals. Simulcast is on for cameras, so each viewer receives the layer that fits its bandwidth.
8. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second [`SpeakerMeter`](src/app/speaker-meter.ts) reads the levels, and [`speaker.ts`](src/app/speaker.ts) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
9. **Screen share.** **Share screen** calls `publishScreen()` from the click, which opens the browser's picker. While a screen track is in the room, everyone gets the presenter layout. The button is disabled for others while someone shares; when the presenter stops from the browser's own bar, the SDK unpublishes the track and the grid comes back.
10. **Connection.** Each tile has a dot from the participant's `connectionQuality`. While the SDK restores a lost connection the page shows a banner, and `limit_exceeded` (the room is full for your plan) becomes a sentence instead of a code.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token function.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound. To play a video with sound, play it on your microphone or send a link.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Keep the API key secret and the passcode in the server's environment. Angular's `environment.ts` files are compiled into the browser bundle and are not the place for them.
- **HTTPS.** Browsers allow the camera, the microphone and screen sharing only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `The server answered 502` or `500`, and `http proxy error` in the log | The functions are not running on port 3000. Start them with `npm run dev`, which runs both |
| `no such meeting` | The link is incomplete, or it was made with another API key |
| `enter your name for this meeting` | The browser joined another meeting since; reload the page and join again |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `Allow the camera and microphone` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions with Vitest (meeting ids, the host passcode, the name, the token's room, identity, lifetime and grants, and no token without the cookie, with a forged or expired cookie or with the cookie of another meeting), of the grid's columns and pages and of the active speaker rules, then `ng test` for the `appAttachTrack` directive. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
