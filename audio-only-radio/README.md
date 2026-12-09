# Internet radio with WHIP and audio-only listeners

A studio computer takes the mixer's output, and FFmpeg encodes it to Opus and publishes it into a purpleUMe room over WHIP. Listeners open a player page, press **Listen**, and join the same room with an audio-only token. A studio panel shows whether the station is on air and how many people listen, sets the now-playing title that every player shows, and receives song requests from listeners. Delay stays at the level of a call, so the host can react to requests live.

Every token of the room carries `maxResolution: 'audio'`: the room carries no video, and minutes are billed at the audio rate. Every listener is a participant, so the room size of your plan is the number of people who can listen at once. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: listener tokens, the studio's WHIP token, the studio panel's routes (passcode cookie, or the passcode as a bearer token for scripts), now playing, the listener count and `GET /healthz` |
| [`studio.mjs`](studio.mjs) | The studio sender: checks FFmpeg, fetches a WHIP token, runs FFmpeg, and starts a new session when one drops |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/index.html`](public/index.html), [`public/player.js`](public/player.js) | The player: Listen, Stop, volume, the on-air state, now playing and the request box |
| [`public/studio.html`](public/studio.html), [`public/studio.js`](public/studio.js) | The studio panel at `/studio` |
| [`test/`](test) | Tests of the routes and tokens, and of `studio.mjs` with a fake FFmpeg |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The server's container, the Railway settings and the Render Blueprint. FFmpeg is not in the image |

## Run it

You need Node.js 20.6 or later, **FFmpeg 8.1 or later built with the `whip` muxer** (OpenSSL), and a purpleUMe account. FFmpeg 8.0.x makes DTLS certificates the media servers refuse about half the time; `studio.mjs` refuses to start with it. Check yours with `ffmpeg -hide_banner -muxers | grep whip`.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-only-radio
   npm install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `STUDIO_PASSCODE`. Start the server:

   ```sh
   npm run dev
   ```

4. In a second terminal, start the studio sender. With `FFMPEG_INPUT` empty it sends a 440 Hz test tone:

   ```sh
   npm run studio
   ```

5. Open http://localhost:3000 and press **Listen**. The state turns to **On air** and the tone plays.
6. Open http://localhost:3000/studio, sign in with the passcode, and type a title under **Now playing**. The player shows it. A request sent from the player appears in the panel.

### The mixer

Connect the mixer's line output to an audio interface on the studio computer and set `FFMPEG_INPUT` to FFmpeg's input for it:

| OS | `FFMPEG_INPUT` |
| --- | --- |
| Linux | `-f pulse -i default` or `-f alsa -i hw:1` |
| macOS | `-f avfoundation -i :0` (`ffmpeg -f avfoundation -list_devices true -i ""` lists them) |
| Windows | `-f dshow -i audio="Line In (USB Audio)"` (`ffmpeg -list_devices true -f dshow -i dummy` lists them) |

`AUDIO_BITRATE` sets the Opus bitrate (default `128k`). Keep the mixer's limiter on, so that peaks do not clip after encoding. `STATION_URL` points `studio.mjs` at your deployed server; it needs only `STATION_URL`, `STUDIO_PASSCODE` and the FFmpeg settings, never the API secret.

### On Railway

Create a service from this repository with the root directory `audio-only-radio`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `STUDIO_PASSCODE` and `TRUST_PROXY=1` in the service's variables, keep one replica, and give it a public domain. Then run `studio.mjs` on the studio computer with `STATION_URL` set to that domain.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `audio-only-radio/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `STUDIO_PASSCODE`, builds the [`Dockerfile`](Dockerfile), runs one instance and checks `GET /healthz`.

## How it works

1. **One room, audio only.** The station is one room (`STATION_ROOM`). Every token says `maxResolution: 'audio'`, so the room is audio-only from the first participant on.
2. **The studio's token.** `studio.mjs` posts to `/api/studio/whip` with the passcode as a bearer token and gets a token for the identity `studio-encoder` that may publish only the `microphone` source and receives nothing, with the WHIP URL. FFmpeg sends it with `-authorization`.
3. **FFmpeg.** `-vn -c:a libopus -application audio -ar 48000 -ac 2 -b:a 128k`, then `-f whip -pkt_size 1200 -ts_buffer_size 1048576`. The packet size keeps RTP payloads at 1200 bytes, as the [WHIP docs](https://purpleume.com/docs/whip/) ask; the larger send buffer keeps FFmpeg 8.1's whip from stopping with `UDP send blocked`.
4. **Staying on air.** FFmpeg tries only the first ICE candidate of the WHIP answer. When that one is TCP or an address family the studio computer cannot reach, the session never comes up (`Could not write header`); a new session usually gets a usable first candidate. So `studio.mjs` tries up to 5 sessions in a row, each with a new token. A session that was on air for a while and then drops is followed by a new one at once.
5. **Listeners.** **Listen** posts to `/api/listen`, which mints a token with `publish: false`, `subscribe: true` and `message: true` for an identity `listener-<uuid>` kept in a signed cookie, so `getToken` gets the same identity back after a reconnect. The player attaches the `studio-encoder` participant's audio track to an `<audio>` element and shows **On air** while that track is there. When the browser refuses to start sound, `playbackBlocked` shows **Tap to listen**.
6. **Now playing.** The panel, or your playout software with `curl -H "Authorization: Bearer $STUDIO_PASSCODE" -H 'content-type: application/json' -d '{"title":"..."}' https://<server>/api/studio/nowplaying`, sets the title. The server sends it with `rooms.sendMessage` on the topic `nowplaying`; players accept it only without a sender, so a listener cannot fake it. New listeners get the current title with their token.
7. **Requests.** The panel joins the room as `studio-panel` with a token that can only send and receive messages. A listener's request is a message on the topic `requests` to `studio-panel`; the first send is retried while the message channel is still opening (`not_connected`).
8. **The listener count.** The panel asks `/api/studio/listeners` every 10 seconds; the server counts the room's participants with `participants.listAll`.

## Before you go live

- **Audience size.** Every listener is a participant, so the room size of your plan caps the audience. Plan for the size you expect, or feed several rooms from one studio (one `studio.mjs` per room).
- **Spending limit.** Listener minutes add up with the audience. Set a spending limit in the dashboard.
- **The passcode.** `STUDIO_PASSCODE` stands in for a real sign-in for the panel, and scripts use it as a bearer token. Use a long random value, and put the panel behind your own login if more people work in the studio. Wrong passcodes are limited to 10 per address in 10 minutes.
- **One panel.** The panel joins with one identity; opening it in a second window disconnects the first from the requests.
- **Requests.** Listeners can send messages to the panel only through this page, but a modified page can send messages to everyone in the room. Players ignore every message that has a sender, and the panel shows requests as text.
- **One process.** The current title lives in the server's memory and is empty after a restart. Run a single instance or keep it in a database.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Railway's and Render's do.
- **The secret.** It stays in the server's environment. The pages and `studio.mjs` never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `FFmpeg 8.0 is too old: use 8.1 or later` | Install FFmpeg 8.1 or later, or set `FFMPEG` to its path |
| `this FFmpeg has no whip muxer` | Use a build with `--enable-openssl` (many distribution packages do not have it) |
| `FFmpeg failed 5 times in a row` | Read the last lines: `Could not write header` many times in a row means UDP to the media servers is blocked from the studio network. Run the [network test](https://purpleume.com/network-test/) there |
| `UDP send blocked, please increase the buffer` | `studio.mjs` passes `-ts_buffer_size 1048576`; if you run FFmpeg yourself, add it before the whip output |
| `the station answered 401` | `STUDIO_PASSCODE` differs between the server and the studio computer |
| `Off air` on the player | `studio.mjs` is not running, or is sending to a server with another `STATION_ROOM` |
| `The studio is not reading requests right now.` | Open the studio panel |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` (or the service's variables) and restart |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests with a made-up secret: the listener, studio and panel tokens (room, identity, grants, `maxResolution`), the listener cookie, the passcode cookie and bearer token with the limit on wrong ones, now playing with the room open and closed, the listener count, FFmpeg's arguments and version check, and the retries of `studio.mjs` with a fake FFmpeg. No request goes to purpleUMe and FFmpeg is not run.

More: [documentation](https://purpleume.com/docs/), [WHIP](https://purpleume.com/docs/whip/), [browser SDK](https://purpleume.com/docs/web-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
