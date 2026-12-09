# Read call stats from a Go participant

A Go program joins a room as a participant called `stats-probe` that only receives, reads the WebRTC statistics of its own connection every 5 seconds with `room.Stats()`, and turns them into round-trip time, packet loss, jitter and bitrates. It logs one line per interval and serves the latest values on `/metrics` for Prometheus and on `/stats` as JSON. The recipe is `watch()` and `summarize()` in [`stats.go`](stats.go).

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The probe adds one participant to the room: at 720p that is $0.072 an hour.** It stays only while somebody else is in the room. On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 probe-hours a month during the beta. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`stats.go`](stats.go) | `watch()` reads `room.Stats()` on a ticker; `summarize()` walks the report (selected candidate pair, inbound and outbound RTP streams); `diff()` turns two reports into one interval; `/metrics` in the Prometheus text format |
| [`main.go`](main.go) | Reads the settings, mints the probe's token, waits until somebody is in the room, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), and leaves when the room is empty |
| [`stats_test.go`](stats_test.go) | Tests with made-up stats reports; no purpleUMe account needed |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image (a static binary on distroless) and the settings for Railway and Render |

## Run it

You need Go 1.26 or later and a purpleUMe account. Something has to publish into the room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-call-stats-go-rtc
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`. `ROOM` is already the quickstart's room. Start the probe:

   ```sh
   go run .
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**. Within a few seconds the probe joins and logs a line every 5 seconds:

   ```text
   16:02:18 rtt=6ms loss=0.0% recv=581kbps send=0kbps jitter=11ms relayed=false
   ```

5. Open http://localhost:8080/metrics, or http://localhost:8080/stats for the same interval as JSON.
6. Leave the quickstart's room. The probe leaves 30 seconds later and `/metrics` goes back to comments only.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the probe's token on this server |
| `ROOM` | required | The room to watch |
| `PORT` | `8080` | Port of `/metrics`, `/stats` and `/healthz` |

| Flag | Default | |
| --- | --- | --- |
| `-every` | `5s` | How often to read the stats |
| `-rtt-warn` | `300` | Log a warning above this round-trip time, in milliseconds |
| `-loss-warn` | `0.05` | Log a warning above this packet loss, 0 to 1 |
| `-identity` | `stats-probe` | The probe's identity; everyone in the room sees it, with the name "Stats probe" |
| `-max-resolution` | `720p` | The room's maximum resolution, the same as in everyone else's tokens |
| `-idle` | `30s` | Leave after nobody else has been in the room for this long |
| `-poll` | `5s` | How often to ask the REST API whether somebody is in the room |

## How it works

1. **Waiting.** Every 5 seconds the program lists the room's participants with `client.Participants.ListAll`. A room that is not open answers `not_found`. The probe joins only when somebody else is in: a room it kept open by itself would count its minutes.
2. **Token.** The program mints its own token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages. `GetToken` mints a new one when the SDK has to connect again after the first one has expired.
3. **The report.** `room.Stats()` returns pion's `webrtc.StatsReport`, the same kinds of entries as a browser's `getStats()`, or nil while there is no connection. Unlike the browser SDK's `getStats()`, it is the raw report, not a summary, so the arithmetic is in `summarize()`:
   - **Round-trip time** and **relayed** come from the candidate pair that the transport entry names as selected (else the nominated one): `CurrentRoundTripTime`, and whether either candidate is of the type `relay`.
   - **Packets and bytes received** are added up over the inbound RTP streams, one per track the probe receives. **Jitter** is the largest of them. **Bytes sent** come from the outbound streams; for a probe that only receives, that stays 0.
4. **Intervals.** The counters grow from the start of the connection, so `diff()` compares two reports: bitrate is 8 × the byte difference ÷ the seconds between them; loss is packets lost ÷ (received + lost) in the interval. When a counter goes backwards, the connection is new: that interval is skipped. A `Reconnected` event also clears the previous report.
5. **Output.** Each interval is a log line, with `WARN` when round-trip time or loss passes its threshold. `/metrics` serves gauges labelled with the room (`purpleume_call_rtt_seconds`, `purpleume_call_packet_loss_ratio`, `purpleume_call_receive_bits_per_second`, `purpleume_call_send_bits_per_second`, `purpleume_call_jitter_seconds`, `purpleume_call_relayed`, `purpleume_call_participants`). Before the first interval it serves only the comments, so a scrape does not record zeros that were never measured.
6. **Leaving.** When nobody else has been in the room for 30 seconds, the probe leaves. The next session of the room starts again from step 1.

These are the numbers of the probe's own connection: how media reaches the place where it runs. To see what each person in the call experiences, read `room.getStats()` in their browser (see [`recipe-call-stats-vanilla`](../recipe-call-stats-vanilla/)).

## Deploy it

- **Railway.** Create a service from this repository with the root directory `recipe-call-stats-go-rtc`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `ROOM` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `recipe-call-stats-go-rtc/render.yaml`. It asks for the same values.

Run one instance per room. `/healthz` answers 200 as long as the web server is up, also while the probe waits or a setting is missing; the log says why.

## Before you go live

- **Put the ticker where you already are.** A probe is a participant: it counts towards the room's limit (10 on the Free plan) and its minutes cost like anyone else's. If you already run a Go recorder, relay or bot in the room, copy `watch()` into it instead of joining a second time.
- **Hide it.** Everyone in the room sees `stats-probe` in the participant list. Filter it out in your call UI by its identity.
- **Protect `/metrics`.** It shows the room name. Keep it on a private network or behind your proxy, where only Prometheus reaches it.
- **Many rooms.** For a room per meeting, start the probe from a `room.started` [webhook](https://purpleume.com/docs/webhooks/) or run one `session()` per room, and add the room label to every series as `/metrics` does.
- **The secret.** Keep `.env` on the server; the Docker image does not contain it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` | Create `.env` with the secret, in the directory you run the program from, or set the variable on your host |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The probe never joins | Nobody is in the room yet, or the publisher uses another room name or an API key of another project |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; start with the same `-max-resolution` as the other tokens |
| `limit_exceeded` | The room is full: the probe needs a place too |
| `recv=0kbps` | The others in the room publish nothing, or turned their camera and microphone off |
| `relayed=true` | Media goes through a TURN server, often behind a strict firewall; expect a higher round-trip time |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the report walk (the selected pair, the nominated pair when the transport names none, the inbound and outbound streams), the per-interval bitrates and loss, a new connection after a reconnect, `/metrics`, `/stats` and `/healthz`, the token's grants, and the settings. They need no purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK stats](https://purpleume.com/docs/web-sdk/#stats).
