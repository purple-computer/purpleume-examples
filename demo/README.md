# Demo host

What runs the live demos on the Example pages of [purpleume.com](https://purpleume.com/examples/). It is not an example: you do not need it to use the samples.

Every visitor gets their own container of the sample, in a room of its own, for a few minutes.

| File | What it does |
| --- | --- |
| `apps.json` | The samples that run here, with their environment |
| `gate.mjs` | The only entrance: picks the container from the host name, starts it on the first page request, limits requests and sessions per address |
| `launcher.mjs` | Starts and removes the containers (read-only, no capabilities, limited memory and CPU). The only process that talks to Docker |
| `keeper.mjs` | Closes every room after five minutes with the REST API, and stops the demos when the day's participant minutes are used |
| `stripe.mjs` | A stand-in for Stripe, so that paid samples can be tried without a card |
| `bridge.js` | Tells the Example page which links the sample has made, so that the second frame can open them |
| `local_only.py` | Lets the gate reach the samples that answer their own computer only |
| `Dockerfile.*`, `build.sh` | Build the images from this checkout |

Tests: `node --test "demo/test/*.test.mjs"`
