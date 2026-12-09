# Relay a drone's video feed into a room with FFmpeg

During an inspection or a search, the people who need to see the drone's camera are rarely standing next to the pilot. On the ground station, FFmpeg takes the feed the drone already gives (MPEG-TS over UDP from a companion computer, or RTMP pushed by the controller app), encodes it again as H.264 Constrained Baseline for an unsteady uplink, and publishes it into the mission room over [WHIP](https://purpleume.com/docs/whip/) as `drone-alpha`. The remote team watches in the browser with cameras off and microphones on, the pilot joins from a phone with audio only, and the pilot's flight notes (position, altitude) arrive beside the video as messages.

**On the Pro plan, the free allowance and the beta credit cover about 138 hours of flight a month during the beta** (the drone, the pilot and 8 people on the team: 10 participants, 720p, video not moderated), and the free allowance alone about 69 hours after it. If your project moderates video by default, the drone's video is moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`relay.mjs`](relay.mjs) | Runs on the ground station: gets the relay's token from the operations server, runs FFmpeg from the drone's feed to WHIP, waits for the feed while the drone is on the ground and starts again after every landing |
| [`app.mjs`](app.mjs) | The operations server: the relay token behind `RELAY_KEY`, team tokens behind `TEAM_PASSCODE`, the pilot's token behind `PILOT_PASSCODE` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the operations server |
| [`public/team.html`](public/team.html) | The team page (`/`): the drone large with the quality of its link, a mute button, and the flight notes |
| [`public/pilot.html`](public/pilot.html) | The pilot page (`/pilot`): audio with the team, and a form for flight notes that can take the phone's GPS position |
| [`test/drone.test.mjs`](test/drone.test.mjs) | Tests of the three tokens and their grants, the passcodes, the inputs, FFmpeg's arguments and the relay's waiting and restarting, with FFmpeg replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The operations server's container and the Railway and Render settings. FFmpeg is not in it: it runs on the ground station |

## Run it

You need Node.js 20.6 or later and a purpleUMe account. On the ground station you also need FFmpeg 8.1 or later built with the `whip` muxer: check with `ffmpeg -hide_banner -muxers | grep whip`. Many distribution packages leave the muxer out, because it needs FFmpeg built with OpenSSL (`--enable-openssl`). FFmpeg 8.0.x makes DTLS certificates that the media servers refuse about half the time.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/drone-video-whip
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, and a `RELAY_KEY`, a `TEAM_PASSCODE` and a `PILOT_PASSCODE` of 12 characters or more each. Start the operations server, and the relay in a second terminal:

   ```sh
   npm run dev
   npm run relay
   ```

   The relay now waits for video on `udp://0.0.0.0:5600`.

4. Without a drone at hand, send a stand-in feed from a third terminal: a test picture in H.264 High with B-frames and AAC, as many drones send it.

   ```sh
   ffmpeg -re -f lavfi -i testsrc2=size=1920x1080:rate=30 -re -f lavfi -i sine=frequency=300 \
     -c:v libx264 -profile:v high -bf 2 -b:v 4M -c:a aac -f mpegts "udp://127.0.0.1:5600?pkt_size=1316"
   ```

5. Open http://localhost:3000, type a name and the team passcode, and click **Join the mission**: the picture appears a few seconds after the feed starts. In another window (or on your phone, over HTTPS) open http://localhost:3000/pilot, type the pilot passcode, and send a flight note: it shows up on the team page. Stop the stand-in feed: 5 s later the team page shows "no feed", and the relay waits for the next flight.

### On the ground station

Copy `relay.mjs` and `package.json` to the ground station (it needs no packages), set `SERVER_URL`, `RELAY_KEY`, `DRONE_INPUT` and `BITRATE`, and run it for the whole mission.

| What the drone gives | `DRONE_INPUT` |
| --- | --- |
| MPEG-TS over UDP (companion computers, many video downlinks) | `udp://0.0.0.0:5600` (the port the downlink sends to) |
| RTMP from the controller app ("custom RTMP" live streaming) | `rtmp://0.0.0.0:1935/live/drone`, and in the app `rtmp://<ground station address>:1935/live/drone` |

### On Railway

Create a service from this repository with the root directory `drone-video-whip`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `RELAY_KEY`, `TEAM_PASSCODE`, `PILOT_PASSCODE`, `MISSION_ROOM`, `AIRCRAFT` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. Use that domain as `SERVER_URL` on the ground station.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `drone-video-whip/render.yaml`. Render asks for the secret, the relay key and the passcodes, builds the Dockerfile and checks `GET /healthz`.

## How it works

1. **The relay token.** The ground station posts to `/api/relay-token` with `Authorization: Bearer <RELAY_KEY>`. The server mints `{ room: MISSION_ROOM, identity: AIRCRAFT, name: AIRCRAFT, ttl: 6 hours, grants: { publish: true, subscribe: false, sources: ['camera'], message: false } }`. WHIP checks the token when a session starts, so the relay asks for a new one before every start of FFmpeg.
2. **The feed.** For UDP, FFmpeg reads MPEG-TS with `timeout=5000000`: 5 s after the feed stops (a landing, a battery swap) FFmpeg ends, and so does the WHIP session; the team sees the drone leave. For RTMP, FFmpeg listens (`-listen 1`) and the controller app pushes to it. FFmpeg opens the WHIP session only once the feed has arrived, so the drone is not in the room while it is on the ground.
3. **Encoding.** `-an`, then 720p at most, 30 fps, `libx264 -profile:v baseline -bf 0 -g 30` (a keyframe every second, so the picture recovers quickly after loss), a constant `BITRATE` (1500k by default), and `-f whip -pkt_size 1200 -ts_buffer_size 1048576`. The larger UDP send buffer keeps a keyframe from filling the default one, which stops FFmpeg with `UDP send blocked` a few seconds after it connects. Drones usually send H.264 High with B-frames, which WHIP does not take, so the picture is always encoded again.
4. **Restarts.** FFmpeg connects to the first ICE candidate of the server's answer only. When that candidate is TCP, or IPv6 on a ground station without it, the session does not come up (`Could not write header`) and the relay starts again a second later; each new try waits for FFmpeg to read the feed again, so the picture can take 10 to 30 s to appear. After a feed ends, the relay starts FFmpeg again and waits for the next flight.
5. **The team.** `/api/team-token` mints `{ publish: true, subscribe: true, sources: ['microphone'], message: false }`: the team talks with cameras off. The page shows the drone large and listens to `connectionQuality` for the drone, so a stall shows as "feed poor" or "feed lost" instead of looking like a still scene, and to `participantLeft` for the end of the feed.
6. **The pilot.** `/api/pilot-token` mints the identity `pilot` with `{ sources: ['microphone'], message: true }`. Flight notes go out with `room.sendMessage(JSON.stringify({ lat, lon, alt, text }), { topic: 'flight' })`, sent again if the first try right after joining reports `not_connected`. The team page accepts `flight` messages only from the identity `pilot`, which only the server gives out.
7. **One room class.** All tokens leave out `maxResolution`, so the room is 720p. The first participant fixes the room's class, so every token of a room carries the same value; an audio-only pilot is a token whose sources are the microphone, not a different `maxResolution`.
8. **Reconnection.** Both pages pass `getToken` to `Room.connect`, and show `reconnecting` and `reconnected`: a phone that moves between cells keeps the call.

## Before you go live

- **Your sign-in.** Replace the passcodes with your users, and decide the mission room from your flight plan: one room per mission, with the aircraft's identity from your fleet list. With two drones, run two relays with two identities (`AIRCRAFT`), each with its own token.
- **The field link.** FFmpeg sends one layer. Set `BITRATE` to what the worst part of the site carries; 1.5 to 2 Mbit/s for 720p is a common start, and the room's limit for a 720p camera is 2 Mbit/s. Video far above it is not forwarded.
- **Network.** FFmpeg's whip muxer uses the first candidate of the server's answer and does not use TURN. The ground station's uplink must allow outbound UDP.
- **Safety.** Keep flight-critical decisions on the pilot's controller. The room is for seeing and advising; a dropped call must not change how the drone is flown.
- **Rules and privacy.** Follow your aviation authority's rules for flying and for live video, and tell the people in the area what is streamed and to whom.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, RELAY_KEY, ...` | Put them in `.env` (or the service's variables), each 12 characters or more, and restart |
| `relay token: HTTP 401` | `RELAY_KEY` on the ground station differs from the server's |
| `DRONE_INPUT must be ...` | Use `udp://<host>:<port>` for MPEG-TS or `rtmp://<host>:<port>/<app>/<key>` |
| `waiting for the drone feed` and nothing more | Nothing arrives at `DRONE_INPUT`: check the downlink's target address and port, and the ground station's firewall |
| `Unknown format 'whip'` | This FFmpeg has no whip muxer. Use FFmpeg 8.1 or later built with `--enable-openssl`, and set `FFMPEG_PATH` |
| `ssl/tls alert bad certificate` | FFmpeg 8.0.x. Use 8.1 or later |
| `UDP send blocked, please increase the buffer via -ts_buffer_size` | Keep `-ts_buffer_size 1048576`; on Linux, raise `net.core.wmem_max` if it still appears |
| `WHIP session did not come up, trying again` over and over | The uplink blocks outbound UDP, or every answer's first candidate was one the ground station cannot reach |
| The team page shows "feed poor" and the picture freezes | Lower `BITRATE` |
| Flight notes do not appear | The pilot page was not connected yet (it says so); send again |

## Test

```sh
npm test
```

runs the tests with FFmpeg replaced: the relay, team and pilot tokens with their identities and grants, the keys and passcodes, the two kinds of input, FFmpeg's arguments, and the relay waiting quietly for a feed and starting again with a fresh token. No request goes to purpleUMe and FFmpeg is not started.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [messages](https://purpleume.com/docs/messages/), [web SDK](https://purpleume.com/docs/web-sdk/), [reconnection](https://purpleume.com/docs/reconnection/).
