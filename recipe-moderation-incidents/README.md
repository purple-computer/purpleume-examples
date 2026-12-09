# List moderation incidents from Node.js

A review page for the people who look back at what moderation flagged. It lists the incidents of your project with `moderation.listAllIncidents` of `@purpleume/server` (`GET /v1/moderation/incidents`), filtered by time, category and room, counts them per participant identity so repeat cases stand out, and bans a flagged participant from the room they are in with `participants.remove(..., { ban: true })`.

Listing incidents and banning cost nothing. Incidents exist only for video your project moderates: moderation bills moderation minutes for each moderated video track, and on the Free plan it is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-moderation-incidents&project-name=recipe-moderation-incidents&repository-name=recipe-moderation-incidents&env=PURPLEUME_API_SECRET,STAFF_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20staff%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a staff passcode. On Vercel, `public/index.html` is a static file and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`api/incidents.js`](api/incidents.js) | `GET /api/incidents`: follows every page of `listAllIncidents` with `since` and `room`, filters the category, returns the rows and the counts per identity |
| [`lib/review.js`](lib/review.js) | The filters (`parseQuery`), one row per incident, and `repeatOffenders()` |
| [`api/ban.js`](api/ban.js) | `POST /api/ban`: `participants.remove(room, identity, { ban: true })`, and a log line with the reason |
| [`lib/staff.js`](lib/staff.js) | The staff check of both: the passcode as a Bearer token, a request limit, and purpleUMe's error codes passed on |
| [`public/index.html`](public/index.html) | The review page: filters, "Flagged most often", the incidents newest first, a **Ban** button per row |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account. The list is empty until moderation has flagged something in the project.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-moderation-incidents
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `STAFF_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode, choose a period and click **Show**. "Flagged most often" counts the incidents per identity; below it, each incident with its room, category, score and the action that ran.
5. **Ban** works while that person is still in the room. Otherwise the page says they are not in it.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-moderation-incidents`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `STAFF_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **The staff check.** The page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. `lib/staff.js` compares it in constant time and allows 60 requests a minute per IP address before any REST call; the API key secret never leaves the server.
2. **The list.** `GET /api/incidents?days=7&category=&room=` turns the period into `since` and calls `purpleume().moderation.listAllIncidents({ since, room, limit: 200 })`, which follows `nextCursor` until the last page. The REST API filters by room and time; the category is filtered in the function. One request returns at most 1000 incidents and says when it stopped there.
3. **Each incident** carries its time, room, the participant's `identity`, the track's source, the category, the score and the action that ran (`notify`, `blur`, `block` or `disconnect`). It is metadata only: purpleUMe does not store video frames.
4. **Repeat cases.** `repeatOffenders()` counts the rows per identity, with the categories and the last time, most first. This works because the identity in the token is yours: put your user id there and every incident points to an account.
5. **Banning.** `POST /api/ban` calls `participants.remove(room, identity, { ban: true })` (`DELETE /v1/rooms/{room}/participants/{identity}?ban=true`). The person is disconnected with the reason `kicked` (`banned` in the SDK error's `reason`), and the same identity is refused in that room while the tokens they hold are valid. Someone who already left answers 404. The reason staff type is written to the log with the room and the identity.

## Before you go live

- **Your token route decides who gets back in.** The ban covers that room and the tokens the person already has. Mark the user banned in your database, and have the route that mints tokens refuse them, for every room.
- **Decisions and appeals.** An incident says what the video check saw and what action ran; the decision about the person is yours. Keep each decision, who made it and why in your own table keyed by the incident id, since that is what you need if a user appeals.
- **What moderation covers.** Video only, in the categories `sexual`, `violence` and `dangerous`. It does not detect child sexual abuse material or estimate age, and audio and chat are not checked. During the beta `violence` and `dangerous` flag harmless scenes more often. If your users report each other, collect the reports in your own tables and show them next to the incidents.
- **Live flags.** For a queue that fills while it happens, add the `moderation.flagged` [webhook](https://purpleume.com/docs/webhooks/) and use this list for history and for gaps; see [moderation-admin](../moderation-admin/).
- **Several reviewers.** Each refresh reads every page again. Cache the answer for a minute when several people keep the page open.
- **Your sign-in.** The passcode stands in for your staff accounts. Check a staff role with your session in `lib/staff.js`, and log the person instead of `staff`.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set STAFF_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `Could not load the incidents: staff passcode required` | The passcode is wrong. Type it again |
| `0 incidents.` | Nothing was flagged in that period: moderation is off for the project, or the video was clear. Choose a longer period |
| `Could not ban ...: not in that room now` | The person already left. Refuse them in your token route instead |
| `(the first 1000: narrow the filters for the rest)` | Choose a shorter period, a category or a room |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests of the functions with a fake `fetch`: a missing or wrong passcode is refused before any REST call, every page of incidents is fetched with `since` and `room`, the identities flagged most often come first, the category filter, the filters are checked, a ban is a `DELETE /v1/rooms/<room>/participants/<identity>` with `ban=true`, and someone not in the room answers 404. No request goes to purpleUMe.

More: [moderation](https://purpleume.com/docs/moderation/), [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/).
