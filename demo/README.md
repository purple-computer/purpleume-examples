# Demo host

What runs the live demos on the Example pages of [purpleume.com](https://purpleume.com/examples/). It is not an example: you do not need it to use the samples.

Every visitor gets their own container of the sample, in a room of its own, for a few minutes.

| File | What it does |
| --- | --- |
| `apps.json` | The samples written by hand, with their environment. `css` adds style rules inside the frame, for a sample that is too tall for it. `auto` begins the call by itself when the Example page asks: the devices to ask for, and the buttons to press (their whole text), on both sides |
| `apps-more.json` | All the others, written by `scan.mjs` from their own files. `off`: why a sample cannot run here. `hold`: why it must not be opened. `public`, `joins` and other marks come from `fixes.json`. They borrow a project per session (`pool`) and open only with `DEMO_POOL_PUBLIC=on` |
| `fixes.json` | Corrections `scan.mjs` adds |
| `run.mjs` | The settings and limits of one container |
| `gate.mjs` | The only entrance: picks the container from the host name, starts it after the check below, limits requests and sessions |
| `start.js`, `solve.js` | The check before a demo starts: the visitor's browser calculates for about a second, and the gate verifies the answer (`Work` in `lib.mjs`). No cookie, no other company |
| `launcher.mjs` | Starts and removes the containers (read-only, no capabilities, limited memory and CPU). The only process that talks to Docker |
| `keeper.mjs` | Closes every room after five minutes with the REST API, and stops the demos when the day's participant minutes are used |
| `stripe.mjs` | A stand-in for Stripe, so that paid samples can be tried without a card |
| `bridge.js` | Tells the Example page which links the sample has made, so that the second frame can open them, when the call is connected and why a camera does not start. Presses the buttons of `auto` |
| `local_only.py` | Lets the gate reach the samples that answer their own computer only |
| `Dockerfile.*`, `build.sh`, `apt-proxy.mjs` | Build the images from this checkout (`build.sh --rest`: those of `apps-more.json`) |
| `smoke.mjs`, `tried.json` | Starts every sample once and asks for its first page; the result of 2026-12-12 |
| `bench.mjs` | Times a spoken turn of the voice agents |

Limits (an IPv6 /64 counts as one address):

| What | Limit |
| --- | --- |
| Sessions per address | 20 an hour, 40 a day, 3 at a time; with an AI 8 an hour, 1 at a time |
| Sessions together | 30 a minute, 40 at a time, 4 of them with an AI, 12 with a lent project |
| Length | 5 minutes (4 with an AI) to connect the call in, and 5 (4) minutes from then on |
| Everything | The participant minutes of a day (`DEMO_DAILY_MINUTES`) |

The check makes automatic starts expensive, but a real browser under a script passes it. The limits are there for that.

Opening another sample:

1. Find its entry in `apps-more.json`. An entry with `pool` gets a purpleUMe project of its own for the session, so it may read the rooms and events of "the whole project". The projects are lent again and again: before the next session `pool.mjs` revokes every token issued so far (`POST /v1/tokens/revoke-all`), closes the rooms and puts the settings back. A project whose tokens cannot be revoked is not lent, because many of these samples use the same room name for every visitor. A sample in `apps.json` shares one project with the others: its room names must differ from visitor to visitor (`{sid}` in the environment, or `"rooms": "per-call"` if it makes a new name for every call), and it must not read the rooms, events or usage of the project. The test refuses a public one that says neither.
2. Correct its pages (`a`, `b`) and the fields to fill in through `fixes.json`, and run `node demo/scan.mjs`.
3. Try it with two browsers, then set `"public": true` in `fixes.json`.

Tests: `node --test "demo/test/*.test.mjs"`
