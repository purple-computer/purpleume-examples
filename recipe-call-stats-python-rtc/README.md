# Read call stats from a Python participant

A Python program joins a room with [`purpleume.rtc`](https://pypi.org/project/purpleume/) as a participant called `stats-probe` that only receives audio, and every 5 seconds turns `room.stats()` into round-trip time and send and receive bitrates. It writes one JSON line per interval, warns when the round trip passes a threshold, and serves the latest interval on `GET /stats`. The recipe is `Probe.watch()` and `interval()` in [`probe.py`](probe.py): put the same task into the voice agent or transcriber you already run, and you can tell a slow model from a slow network.

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The probe adds one participant to the room: at 720p that is $0.072 an hour, in an audio-only room $0.015.** It stays only while somebody else is in the room. On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 probe-hours a month in 720p rooms during the beta. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`probe.py`](probe.py) | `Probe.watch()` reads `room.stats()` in a task of its own; `interval()` turns two readings into bitrates; `session()` joins and leaves; `run()` waits until somebody is in the room; `GET /stats` and `GET /healthz` with asyncio only |
| [`test_probe.py`](test_probe.py) | Tests of the settings, the token, the intervals, the stats task and the HTTP answers |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later and a purpleUMe account. Somebody has to be in the room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-call-stats-python-rtc
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`. `ROOM` is already the quickstart's room. Start the probe:

   ```sh
   python probe.py
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**. Within a few seconds the probe joins and prints a line every 5 seconds:

   ```json
   {"at": 1796801528.887, "room": "quickstart", "rttMs": 7.4, "recvKbps": 35.3, "sendKbps": 0.8, "relayed": false, "seconds": 5.004}
   ```

5. Open http://localhost:8080/stats for the latest interval.
6. Leave the quickstart's room. The probe leaves 30 seconds later.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the probe's token on this machine |
| `ROOM` | required | The room to watch |
| `STATS_EVERY` | `5` | Seconds between two readings, 1 or more |
| `RTT_WARN_MS` | `300` | Log a warning above this round-trip time |
| `MAX_RESOLUTION` | `720p` | The room's maximum resolution, the same as in everyone else's tokens |
| `PORT` | `8080` | Port of `/stats` and `/healthz` |

## How it works

1. **Waiting.** Every 5 seconds the program lists the room's participants with the `AsyncClient` (`participants.list_all`). A room that is not open raises `NotFoundError`. The probe joins only when somebody else is in: a room it kept open by itself would count its minutes.
2. **Token.** `AccessToken(secret).mint(...)` signs the token on this machine. The grants are written out: `Grants(publish=False, subscribe=True, sources=[], message=False)`. It joins with `await rtc.connect(token, subscribe="audio", on_event=..., get_token=...)`: audio is enough for the connection to carry media, and `get_token` signs a new token when the SDK reconnects after the first one has expired.
3. **The reading.** `await room.stats()` returns a `ConnectionStats` with `relayed` (through a TURN server), `round_trip_time` in seconds (None until it has been measured) and `bytes_sent` and `bytes_received` since the connection started, or None while there is no connection. It is a summary of the connection, not of each track: it has no packet loss figure.
4. **Intervals.** `interval()` compares two readings: 8 × the byte difference ÷ the seconds between them, with `time.monotonic()` so a change of the clock does not matter. The first reading only starts the count. When a counter goes backwards the connection is new, and that interval is skipped; a `Reconnected` event also forgets the previous reading.
5. **Its own task.** `Probe.watch()` runs in `asyncio.create_task`, next to whatever else the program does, so a long model call in an agent does not delay it. The probe cancels it before it leaves the room.
6. **Output.** One JSON line per interval on standard output, a warning on standard error above `RTT_WARN_MS`, and the latest interval on `GET /stats`. `/healthz` answers 200 while the process runs, also when a setting is missing.

The numbers are those of the probe's connection: how media reaches the machine it runs on. To see what each person in the call experiences, read `room.getStats()` in their browser (see [`recipe-call-stats-vanilla`](../recipe-call-stats-vanilla/)).

## Deploy it

- **Railway.** Create a service from this repository with the root directory `recipe-call-stats-python-rtc`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `ROOM` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `recipe-call-stats-python-rtc/render.yaml`. It asks for the same values.

Run one instance per room.

## Before you go live

- **Put the task where you already are.** A probe is a participant: it counts towards the room's limit (10 on the Free plan) and its minutes cost like anyone else's. In a voice agent or a transcriber, copy `Probe.watch()` and start it next to your work after `rtc.connect`.
- **Hide it.** Everyone in the room sees `stats-probe` in the participant list. Filter it out in your call UI by its identity.
- **`/stats` shows the room name.** Keep it on a private network, or block it at your proxy.
- **Reading the numbers.** A round trip that jumps while the bitrate holds points at the network; an agent that answers late while the round trip stays low points at the model. `relayed` true means media goes through a TURN server, common behind strict firewalls.
- **The secret.** Keep `.env` on the server; the Docker image does not contain it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ROOM` | Add it to `.env` or to the service's variables and restart |
| `PURPLEUME_API_SECRET is not a complete API key secret` | Copy the whole secret, `pum_sk_` included |
| The probe never joins | Nobody is in the room, or the page uses another room name or an API key of another project |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `limit_exceeded` | The room is full: the probe needs a place too |
| `"rttMs": null` | The round trip is measured a few seconds after the media connection starts |
| `"recvKbps": 0.4` | Nobody in the room is publishing a microphone; what is left is the connection's own traffic |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the settings, the probe's grants, the bitrates of an interval, a new connection after a reconnect, a reading without round-trip time, the stats task with a fake room (the first reading, a missing connection, the warning), `Reconnected`, and the HTTP answers. No request goes to purpleUMe.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
