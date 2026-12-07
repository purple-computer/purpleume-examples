# Broadcast from OBS and watch in the browser

OBS Studio publishes into a room over WHIP, and a web page plays it. Viewers can watch but not publish.

| File | What it does |
| --- | --- |
| [`stream-key.mjs`](stream-key.mjs) | Prints the OBS settings, with a token that can publish into the room |
| [`server.mjs`](server.mjs) | Serves the viewer page and signs tokens that can only watch |
| [`public/app.js`](public/app.js) | Joins the room and plays the broadcast |

## Run it

You need Node.js 20.6 or later, OBS Studio 30 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/obs-broadcast
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm start
   ```

4. Open http://localhost:3000 and click **Watch**. The page waits for the broadcast.
5. In a second terminal, print the settings for OBS and enter them under **Settings > Stream**:

   ```sh
   npm run key
   ```

6. Set up the encoder as below, then click **Start Streaming** in OBS. The page shows the broadcast.

## OBS encoder settings

Under **Settings > Output**, choose the output mode **Advanced** and open the **Streaming** tab.

| Setting | Value |
| --- | --- |
| Audio Encoder | Opus |
| Video Encoder | x264, or a hardware H.264 encoder |
| Rate Control | CBR |
| Bitrate | 1500 Kbps or less |
| Keyframe Interval | 1 s |
| Profile | baseline |
| Tune (x264) | zerolatency |
| B-frames | 0 (for x264, put `bframes=0` in **x264 Options**) |

Use 1280x720 at 30 fps under **Settings > Video**, and 48 kHz under **Settings > Audio**.

B-frames matter most: with them, the picture stutters or jumps back in time in browsers.

### Several qualities at once

Recent versions of OBS show **Simulcast** under **Settings > Stream**. Set **Total Layers** to 2 or 3 and OBS also sends smaller pictures. A viewer on a slower connection then gets one of those instead of a paused video. Three layers take about 3 Mbps of upload in total; four are not supported.

## How it works

1. The token is the stream key. It names the room and the identity `studio`, and it may publish a camera and a microphone.
2. OBS joins as an ordinary participant, so the page receives it with the same `trackSubscribed` event as a browser.
3. Viewers get a token with `grants: { publish: false }`.

## Before you use it in your application

- `/token` gives a viewer token to anyone who asks, so this server listens on your computer only, and `/token` also refuses requests that came through a tunnel or a proxy. Do not publish this server: anyone who could reach `/token` could watch your broadcast, on your bill. In your application, check who may watch.
- Make one stream key per broadcast, valid for the event plus a margin. OBS needs a valid token each time it reconnects.
- To cut a broadcast off, remove the participant on your server. With `ban: true`, the identity `studio` cannot rejoin this room until its current tokens expire, so use another identity to go live again sooner:

  ```js
  await new PurpleumeClient({ apiSecret }).participants.remove('broadcast', 'studio', { ban: true });
  ```

- Every viewer is a participant. The number of people in a room [depends on your plan](https://purpleume.com/docs/concepts/).

## If it does not work

| What you see | What to do |
| --- | --- |
| OBS cannot connect | Run `npm run key` again: the token may have expired or been copied incompletely |
| The page stays on "Waiting for the broadcast" | Check that OBS is streaming, and that both use the same API key project |
| Sound but no video | Check that **Total Layers** under **Simulcast** is 3 or less, then check the encoder settings above, starting with the profile |
| The video stutters or jumps back | Set B-frames to 0 |
| "Video paused: slow connection" | Use 2 or 3 layers, or lower the bitrate in OBS |

More: [WHIP](https://purpleume.com/docs/whip/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
