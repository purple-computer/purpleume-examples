# Relay a stage room into audience rooms, in Go

A town hall: the speakers are in a stage room, and the audience sits in several audience rooms, by team, region or language, where they see and hear each other. A Go program joins the stage as a participant that only receives and enters every audience room once per speaker, publishing that speaker's camera, microphone and screen there. Each audience room shows the stage at the top and its own participants below. Together the rooms reach more people than one room holds, and each group keeps its own conversation.

Every connection is a participant: the relay counts once in the stage, and each speaker's stand-in counts once in each audience room. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`relay.go`](relay.go) | Joins the stage with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), opens a connection per speaker in each audience room, and copies each track frame by frame |
| [`main.go`](main.go) | Settings, and the loop that waits until somebody is on the stage |
| [`server.go`](server.go) | A page to try it, its tokens (`POST /api/token`, a passcode for the stage and one for the audience rooms), `/status` and `/healthz` |
| [`index.html`](index.html) | The page: pick a room, join, see the stage at the top and the room's own participants below |
| [`relay_test.go`](relay_test.go) | Tests |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the Railway and Render settings |

## Run it

You need Go 1.26 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/room-relay
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `SPEAKER_PASSCODE` and an `AUDIENCE_PASSCODE` of at least 12 characters each, and start the relay:

   ```sh
   go run .
   ```

4. Open http://localhost:8080, pick `townhall-stage`, type a name and the speaker passcode, and click **Join**. Within five seconds the log says `relaying townhall-stage to townhall-a, townhall-b`.
5. In other browsers (or private windows), join `townhall-a` and `townhall-b` with the audience passcode. Each shows the speaker under **From the stage**, and the people of that room under **In this room**. Join `townhall-a` twice to see that the two audience members see each other, while `townhall-b` does not see them.
6. Leave the stage: its tile disappears from the audience rooms. Thirty seconds later the relay leaves the stage too, and waits for the next speaker.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | The API key secret |
| `STAGE_ROOM` | required | The room of the speakers |
| `AUDIENCE_ROOMS` | required | The audience rooms, separated by commas |
| `SPEAKER_PASSCODE`, `AUDIENCE_PASSCODE` | | For the page only: at least 12 characters each |
| `RELAY_SOURCES` | `camera,microphone,screen` | What to relay; `microphone,screen` relays the voice and the slides without the faces |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution; every token of a room must have the same. `1080p` needs the Business plan |
| `PORT` | `8080` | |

### On Railway or Render

Railway: create a service from your copy of this repository with the root directory `room-relay`; [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Render: **New > Blueprint** with the path `room-relay/render.yaml`. Set the variables above. Run one instance per stage: two relays for the same stage would put every speaker into each audience room twice.

## How it works

1. **Waiting.** Every five seconds `main.go` lists the stage's participants with the REST API. A stage that is not open answers `not_found`. The relay joins only when somebody is there, so it never opens the stage by itself.
2. **The stage.** The relay's token may receive and nothing else (`publish: false`, no sources, no messages). Each speaker's track arrives with a `TrackSubscribed` event, also for speakers who were there first. Sources outside `RELAY_SOURCES` are unsubscribed at once. For a camera sent in several sizes it asks for the largest (`SetQuality(rtc.QualityHigh)`); the audience rooms receive it as one size.
3. **One stand-in per speaker and room.** A participant publishes at most one track per source, so two speakers' cameras need two participants. On a speaker's first track the relay connects to every audience room as `stage:<identity>`, with the speaker's name, a token that may publish the relayed sources and receives nothing (`Subscribe: rtc.SubscribeNone`). The page puts every participant whose identity starts with `stage:` in the stage area. The page's own tokens get random identities, so nobody can pose as a relayed speaker.
4. **Copying.** For each stage track, `forward()` reads the first frame to learn the codec, creates one local track per audience room with that codec and source, publishes each, and writes every frame to all of them with `WriteSample`. Nothing is decoded or encoded: Opus stays Opus, VP8 or H.264 stays as the speaker's browser sent it, and the relay needs little CPU.
5. **Keyframes.** Someone who joins an audience room needs a picture to start from. The local track's `OnKeyframeRequest` asks the speaker's browser for one through `RequestKeyframe`, at most once a second. After lost packets the relay holds video frames back until the next keyframe, and asks for it.
6. **Leaving.** When a speaker leaves the stage, their stand-ins leave the audience rooms and the tiles disappear. When the stage has been empty for 30 seconds, the relay leaves it and goes back to waiting.

## Before you go live

- **Your sign-in.** The two passcodes stand in for your accounts. Decide in `server.go` who may speak and which audience room each person belongs to, and keep the room names out of reach of people who should not pick them.
- **Who hears what.** The relay sees and hears everything it forwards, and forwards it to every audience room. If some speakers or sources must not reach some rooms, decide that in the relay (`RELAY_SOURCES`, or a rule per room in `speaker()`), not on the page.
- **Cost and bandwidth.** Each speaker adds one participant in each audience room, and the relay sends each forwarded track once per audience room. Three speakers and ten audience rooms make 30 stand-ins and 60 outgoing tracks: run the relay on a machine with the upload for it, close to Fremont.
- **Questions to the stage.** The audience rooms are separate rooms: a message sent there does not reach the stage. To pass questions on, collect them on your server and send them to the stage room with the REST API's `POST /v1/rooms/{room}/messages`, after a moderator approves them.
- **Moderation.** Each room moderates the video published in it. A speaker's video is checked in the stage, and again as the stand-in's camera in each audience room when moderation is on for the project; the stand-in can be blurred, blocked or disconnected there like anyone else.
- **Start and stop.** Start the relay with the event, or keep it running: it costs nothing while nobody is on the stage. Run one process per stage.
- **Secret.** Keep `.env` on the server. The API key secret never reaches a page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `not_configured: set ...` in the log or `/status` | Set the variable it names in `.env` and restart |
| `Could not join: wrong passcode` | The passcode is wrong, or the stage's passcode was used for an audience room (or the other way round) |
| `Could not join: room_resolution_mismatch` | The room was opened by a token with another `maxResolution`. Use the same `MAX_RESOLUTION` everywhere, or wait until the room has closed |
| Nothing under **From the stage** | Check `/status`: `waiting` means nobody is on the stage yet; the relay looks every five seconds |
| `not published in ...: forbidden` | `RELAY_SOURCES` includes a source the speaker's token cannot send, or `MAX_RESOLUTION` is `audio` for video |
| `limit_exceeded` | An audience room is full: the stand-ins count towards its size like everyone else |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests: the settings from the environment (duplicates and blanks dropped, the stage refused as an audience room, unknown sources refused), the relay's tokens (receive only in the stage; `stage:<identity>`, publish only, the relayed sources in an audience room), the video gate that holds frames after a loss until a keyframe, at most one keyframe request a second, the page's tokens (the right passcode per room, no other room, no short passcode), and `/healthz` without any settings. No request goes to purpleUMe.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [server SDKs](https://purpleume.com/docs/server-sdks/), [messages](https://purpleume.com/docs/messages/).
