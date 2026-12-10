# Several OBS instances as cameras in one room

A small live production: two or three computers run OBS Studio, each with its own camera, and each sends into the same room over [WHIP](https://purpleume.com/docs/whip/) as its own participant (`cam-wide`, `cam-close`, ...). A director page shows every camera side by side with a tally light and a **Take** button. Viewers see only the camera on air: their page subscribes to that one camera's picture and sound, and when the director takes another camera, the server tells every viewer with a room message and their page switches.

**On the Pro plan, the free allowance and the beta credit cover about 138 hours a month of 3 OBS cameras, a director and 6 viewers during the beta** (10 participants, 720p, video not moderated), and the free allowance alone about 69 hours after it. Every OBS instance is a participant for as long as it sends, on air or not, and so is every viewer. A 1080p room needs the Business plan and costs more per minute. If your project moderates video by default, the cameras are moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`stream-keys.mjs`](stream-keys.mjs) | Prints the OBS settings of each camera, with its stream key: a token that publishes as `cam-<id>` |
| [`cameras.mjs`](cameras.mjs) | The cameras of `CAMERAS`, and the stream key of one camera |
| [`app.mjs`](app.mjs) | The production server: watch tokens behind `DIRECTOR_PASSCODE` and `VIEWER_PASSCODE`, the camera on air, and the program message |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the server |
| [`public/director.html`](public/director.html) | The director page (`/director`): every camera, the tally light, **Take**, and the sound of the camera on air |
| [`public/index.html`](public/index.html) | The viewer page (`/`): the camera on air, and nothing else |
| [`test/multi-camera.test.mjs`](test/multi-camera.test.mjs) | Tests of the stream keys, the passcodes, the watch tokens, the program and its message |
| [`Dockerfile`](Dockerfile) | The production server's container, for when viewers watch from elsewhere |

## Run it

You need Node.js 20.6 or later, OBS Studio 30 or later on each camera computer, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/obs-multi-camera
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `DIRECTOR_PASSCODE` and a `VIEWER_PASSCODE` (12 characters or more each, not the same), and list your cameras in `CAMERAS`, for example `wide:Wide shot,close:Close-up`.
4. Start the server:

   ```sh
   npm run dev
   ```

5. Print the OBS settings of every camera, and enter each camera's settings in its OBS under **Settings > Stream** (Service `WHIP`, the Server and the Bearer Token):

   ```sh
   npm run keys            # every camera
   npm run keys -- close   # one camera
   ```

6. Set up each OBS as in **OBS settings** below, and click **Start Streaming** in each.
7. Open http://localhost:3000/director and type the director passcode: every camera appears in its card, the first one on air. Open http://localhost:3000 in another browser, type the viewer passcode: the camera on air plays. Click **Take** under another camera on the director page: the viewer page cuts to it.

## OBS settings

The same settings on every camera computer. Under **Settings > Output**, choose the output mode **Advanced** and open the **Streaming** tab.

| Setting | Value |
| --- | --- |
| Audio Encoder | Opus |
| Video Encoder | x264, or a hardware H.264 encoder |
| Rate Control | CBR |
| Bitrate | 1500 Kbps or less (3000 in a 1080p room) |
| Keyframe Interval | 1 s |
| Profile | baseline |
| Tune (x264) | zerolatency |
| B-frames | 0 (for x264, put `bframes=0` in **x264 Options**) |

Under **Settings > Video**, set the output resolution to the room's class (1280x720, or 1920x1080 with `MAX_RESOLUTION=1080p`) and the same frame rate on every camera, so that a cut does not change the motion. Under **Settings > Audio**, 48 kHz. Under **Settings > Advanced**, keep **Automatically Reconnect** on: OBS then connects again with the same stream key after a network drop.

Recent versions of OBS show **Simulcast** under **Settings > Stream**. With **Total Layers** at 2 or 3, OBS also sends smaller pictures, and a viewer on a slower connection gets one of those instead of a paused picture. Three layers take about 3 Mbps of upload per camera.

### Sound

Each camera sends its own sound, and viewers hear the sound of the camera on air, so a cut changes the sound too. For one continuous sound (a mixer, a commentator), feed it into every OBS, or give the cameras that should stay silent a muted audio source.

## How it works

1. **The stream keys.** `stream-keys.mjs` mints, for each camera of `CAMERAS`, `{ room: ROOM, identity: 'cam-<id>', name: <label>, ttl: STREAM_HOURS, maxResolution, grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false } }`. OBS sends it as the Bearer Token on every connect, and it is checked only then, so it covers the production plus a margin. Every camera has its own identity: two OBS instances with the same key would replace each other.
2. **The director.** `/api/director-token` checks the director passcode and mints a watch-only token (`publish: false`). The page connects with `messages: true`, subscribes to every camera, shows its picture in its card, and plays only the sound of the camera on air.
3. **Take.** **Take** posts the camera to `/api/program`. The server checks the director passcode and the camera, remembers it as on air, and sends `{"program":"cam-close"}` with the topic `program` to the room through the REST API (`rooms.sendMessage`). Before anyone is in the room the API answers `not_found`; the program is still set, and everyone who joins gets it with their token. Several director pages stay in step through the same message.
4. **The viewers.** `/api/viewer-token` checks the viewer passcode and answers a watch-only token, the camera on air and the labels. The page connects with `autoSubscribe: false`, so it receives nothing it did not ask for, and `messages: true`. It subscribes to the picture and the sound of the camera on air. On a `program` message without a sender (only the server sends those), it subscribes to the new camera first, shows it, then unsubscribes from the previous one, so the cut does not go through a black picture and a viewer receives one camera at a time.
5. **Gaps.** Messages sent while a viewer's messages connection is down do not reach them. When it is open again (`messagesState`), the page asks the server for the camera on air. When the camera on air restarts its OBS, the page subscribes to it again (`trackPublished`).

## Before you go live

- **Stream keys.** Print the keys on the production computer and enter them in OBS there: whoever has a key can go live as that camera until it expires. To cut a camera off, remove its participant with the REST API (`participants.remove`), with `ban: true` to keep its key out.
- **Your sign-in.** Replace the two passcodes with your sign-in. The director passcode lets someone choose what every viewer sees.
- **Viewers elsewhere.** Run the server where viewers can reach it (the [`Dockerfile`](Dockerfile) builds it for any container host; set `TRUST_PROXY=1` behind a proxy) and use its address for the pages. OBS does not talk to this server: it sends to purpleUMe directly.
- **Room size.** Cameras, director pages and viewers are all participants of the one room: 10 on the Free plan, 25 on Pro, 100 on Business. For a larger audience, give viewers a room of their own fed by a relay, or play the program over [WHEP](https://purpleume.com/docs/whep/) with `identity=` set to the camera on air.
- **The program after a restart.** The camera on air is kept in memory, and a restart of the server starts again with the first camera. Keep it in your database if that matters.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, CAMERAS, ...` | Put them in `.env`: at least one camera, two different passcodes of 12 characters or more, and `MAX_RESOLUTION` `720p` or `1080p` |
| OBS cannot connect | Run `npm run keys` again: the key may have expired or been copied incompletely |
| A card stays on "not sending" | That OBS is not streaming, or uses another camera's key. Check its Bearer Token against `npm run keys -- <id>` |
| One camera stops when another starts | Two OBS instances use the same key. Give each its own camera id |
| Sound but no picture from a camera | Check that **Total Layers** under **Simulcast** is 3 or less and the encoder settings above, starting with the profile, and that the output resolution is within the room's class |
| The picture stutters or jumps back | Set B-frames to 0 in that OBS |
| Viewers do not cut when the director clicks **Take** | Both pages need the latest page from this server (`messages: true`); check the server's log for `program message:` errors |
| "Video paused: slow connection" on a viewer | Use 2 or 3 Simulcast layers, or lower the bitrate in OBS |

## Test

```sh
npm test
```

runs the tests: the stream keys with their identities, labels, grants, room class and lifetime, the passcodes, the director and viewer tokens, the first camera on air, **Take** and the program message, and a take before anyone is in the room. No request goes to purpleUMe.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [messages](https://purpleume.com/docs/messages/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [pricing](https://purpleume.com/pricing/).
