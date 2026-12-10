# Stream amateur sports with several OBS cameras and a viewer switch

A club match with a few laptops around the ground: each runs OBS Studio with a camera (the main stand, behind each goal) and sends into the same room over [WHIP](https://purpleume.com/docs/whip/). Each viewer is their own director: they see every angle as a small picture under the big one and taps the one they want; the page remembers the choice. Only one camera, the one with the commentary or the crowd microphone, may send sound, so switching angles never changes what viewers hear.

**On the Pro plan, the free allowance and the beta credit cover about 55 hours a month of 3 cameras watched by 22 people during the beta** (25 participants, the most in a Pro room, 720p, video not moderated), and the free allowance alone about 27 hours after it. Every camera and every viewer is a participant. A 1080p room needs the Business plan and costs more per minute. If your project moderates video by default, the cameras are moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`stream-keys.mjs`](stream-keys.mjs) | Prints the OBS settings of each angle, with its stream key: a token that publishes as `angle-<id>`, with sound only for `SOUND_ANGLE` |
| [`cameras.mjs`](cameras.mjs) | The angles of `ANGLES`, what each camera may send, and the stream key of one angle |
| [`app.mjs`](app.mjs) | The match server: watch-only tokens behind `EVENT_PASSCODE`, with the angles and the sound angle |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the server |
| [`public/index.html`](public/index.html) | The viewer page (`/`): the chosen angle big, the others small, a tap to switch |
| [`test/sports.test.mjs`](test/sports.test.mjs) | Tests of the angles, the sound grant, the stream keys and the viewer tokens |
| [`Dockerfile`](Dockerfile) | The match server's container, for any container host |

## Run it

You need Node.js 20.6 or later, OBS Studio 30 or later on each camera laptop, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/multi-camera-sports
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `EVENT_PASSCODE` (8 characters or more), list the angles in `ANGLES` and name the one with the sound in `SOUND_ANGLE`.
4. Start the server:

   ```sh
   npm run dev
   ```

5. Print the OBS settings of every angle, and enter each angle's settings in its OBS under **Settings > Stream** (Service `WHIP`, the Server and the Bearer Token):

   ```sh
   npm run keys             # every angle
   npm run keys -- goal-a   # one angle
   ```

6. Set up each OBS as in **OBS settings** below, and click **Start Streaming** in each.
7. Open http://localhost:3000 and type the code: the first angle plays big with the sound, the others play small underneath. Tap another angle: it goes big. Reload the page: it opens on the angle you chose.

For viewers outside your network, run the server on a host they can reach: the [`Dockerfile`](Dockerfile) builds it for any container host. Set `TRUST_PROXY=1` behind a proxy. OBS does not talk to this server: it sends to purpleUMe directly.

## OBS settings

The same settings on every camera laptop. Under **Settings > Output**, choose the output mode **Advanced** and open the **Streaming** tab.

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

Under **Settings > Video**, set the output resolution to the room's class (1280x720, or 1920x1080 with `MAX_RESOLUTION=1080p`). Under **Settings > Audio**, 48 kHz. Under **Settings > Advanced**, keep **Automatically Reconnect** on: a ground's network drops now and then.

**Simulcast** (under **Settings > Stream** in recent versions of OBS): set **Total Layers** to 2 or 3 on every camera. The small pictures on the viewer page then get the smallest layer, and only the big one gets the full picture, so a viewer on a phone receives one full picture and a few small ones instead of every camera at full size. Three layers take about 3 Mbps of upload per camera. Without Simulcast, every small picture is a full stream.

The cameras other than `SOUND_ANGLE` can keep their microphone in OBS: their key does not allow sound, so the server answers their sound `inactive` and only their picture reaches viewers.

## How it works

1. **The stream keys.** `stream-keys.mjs` mints, for each angle of `ANGLES`, `{ room: ROOM, identity: 'angle-<id>', name: <label>, ttl: STREAM_HOURS, maxResolution, grants: { publish: true, subscribe: false, sources, message: false } }`, with `sources: ['camera', 'microphone']` for `SOUND_ANGLE` and `['camera']` for the others. OBS sends it as the Bearer Token on every connect, and it is checked only then, so it covers the match plus a margin.
2. **The sound.** A WHIP section whose source the token does not grant is answered `inactive` while the rest is published. The goal cameras publish their picture only, and every viewer hears the one microphone of the sound angle, whichever angle they watch.
3. **The viewer token.** `/api/viewer-token` checks the code and mints `{ identity: 'fan-<random>', ttl: 600, maxResolution, grants: { publish: false, subscribe: true } }`, and answers the angles and their labels.
4. **The switch.** The page subscribes to every angle. The chosen one is shown big with `setQuality('auto')`; the others are shown small with `setQuality('low')`, which makes the server forward their smallest Simulcast layer from the next keyframe on, without a new connection. A tap swaps the two qualities and moves the pictures; nothing reconnects, so the switch is immediate. The choice is kept in `localStorage`.
5. **Cameras that come and go.** A button is shown for every angle of `ANGLES` from the start. When an OBS starts, its picture appears in its button (`trackSubscribed`); when it stops, it goes away (`trackUnsubscribed`) and the button stays.

## Before you go live

- **The people filmed.** Players, referees and spectators are on camera, and many amateur matches include minors. Get the club's and the parents' agreement before you stream, and decide who may watch.
- **Tickets.** Replace the event code with your ticketing or sign-in, and mint the viewer token only for someone who has a ticket for this match.
- **Room size.** Cameras and viewers share the one room: 10 on the Free plan, 25 on Pro, 100 on Business. For a larger audience, relay the match into a second room, or play angles over [WHEP](https://purpleume.com/docs/whep/).
- **Upload at the ground.** Each camera needs its bitrate in upload, more with Simulcast, all at once over the ground's connection. Test it at the ground before the match, and lower the bitrate if the pictures pause.
- **Stream keys.** Whoever has a key can go live as that angle until it expires. To cut a camera off, remove its participant with the REST API (`participants.remove`), with `ban: true` to keep its key out.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, ANGLES, SOUND_ANGLE ...` | Put them in `.env`: at least one angle, a `SOUND_ANGLE` that is one of them, a code of 8 characters or more, and `MAX_RESOLUTION` `720p` or `1080p` |
| OBS cannot connect | Run `npm run keys` again: the key may have expired or been copied incompletely |
| An angle stays on "Waiting for this angle" | That OBS is not streaming, or uses another angle's key. Check its Bearer Token against `npm run keys -- <id>` |
| One camera stops when another starts | Two laptops use the same key. Give each its own angle |
| No sound | The sound camera is not streaming, or its OBS has no microphone or a muted one. Only `SOUND_ANGLE` sends sound; tap **Turn the sound on** if the browser held it back |
| Sound but no picture from an angle | Check that **Total Layers** is 3 or less and the encoder settings above, starting with the profile, and that the output resolution is within the room's class |
| The small pictures use as much data as the big one | Simulcast is off in that OBS: `setQuality('low')` has no smaller layer to choose |
| The picture stutters or jumps back | Set B-frames to 0 in that OBS |

## Test

```sh
npm test
```

runs the tests: the angles with their identities and labels, the sound granted to the sound angle only, the stream keys with their grants, room class and lifetime, the viewer tokens behind the code, and the checks of the settings. No request goes to purpleUMe.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [simulcast](https://purpleume.com/docs/simulcast/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [pricing](https://purpleume.com/pricing/).
