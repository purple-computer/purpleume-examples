# Demo host

What runs the live demos on the Example pages of [purpleume.com](https://purpleume.com/examples/). It is not an example: you do not need it to use the samples.

Every visitor gets their own container of the sample, in a room of its own, for a few minutes.

| File | What it does |
| --- | --- |
| `apps.json` | The samples written by hand, with their environment |
| `apps-more.json` | All the others, written by `scan.mjs` from their own files. `off`: why a sample cannot run here. `hold`: why it must not be opened. `public`, `joins` and other marks come from `fixes.json`. They borrow a project per session (`pool`) and open only with `DEMO_POOL_PUBLIC=on` |
| `fixes.json` | Corrections `scan.mjs` adds |
| `run.mjs` | The settings and limits of one container |
| `gate.mjs` | The only entrance: picks the container from the host name, starts it on the first page request, limits requests and sessions per address |
| `launcher.mjs` | Starts and removes the containers (read-only, no capabilities, limited memory and CPU). The only process that talks to Docker |
| `keeper.mjs` | Closes every room after five minutes with the REST API, and stops the demos when the day's participant minutes are used |
| `stripe.mjs` | A stand-in for Stripe, so that paid samples can be tried without a card |
| `bridge.js` | Tells the Example page which links the sample has made, so that the second frame can open them |
| `local_only.py` | Lets the gate reach the samples that answer their own computer only |
| `Dockerfile.*`, `build.sh`, `apt-proxy.mjs` | Build the images from this checkout (`build.sh --rest`: those of `apps-more.json`) |
| `smoke.mjs`, `tried.json` | Starts every sample once and asks for its first page; the result of 2026-12-12 |
| `bench.mjs` | Times a spoken turn of the voice agents |

Opening another sample:

1. Find its entry in `apps-more.json`. An entry with `pool` gets a purpleUMe project of its own for the session, so it may read the rooms and events of "the whole project". A sample in `apps.json` shares one project with the others: its room names must differ from visitor to visitor (`{sid}` in the environment, or `"rooms": "per-call"` if it makes a new name for every call), and it must not read the rooms, events or usage of the project. The test refuses a public one that says neither.
2. Correct its pages (`a`, `b`) and the fields to fill in through `fixes.json`, and run `node demo/scan.mjs`.
3. Try it with two browsers, then set `"public": true` in `fixes.json`.

Tests: `node --test "demo/test/*.test.mjs"`
