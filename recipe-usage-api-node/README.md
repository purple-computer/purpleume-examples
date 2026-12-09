# Read usage from Node.js

Your project's usage in your own admin dashboard, from Node.js. `readUsage()` in [`api/usage.js`](api/usage.js) calls `usage.get({ from, to, granularity })` of [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server): participant minutes and moderation minutes per day or per month, and how much of the account's free allowance the current billing period has used, in dollars. Answers are kept for 5 minutes, so a dashboard that many people keep open does not call the API on every view. A page shows them with a CSV download, and `GET /api/usage` returns them as JSON for your own charts.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Reading usage costs nothing. The page shows the free allowance the API reports for your account's current billing period. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-usage-api-node&project-name=recipe-usage-api-node&repository-name=recipe-usage-api-node&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and an admin passcode. On Vercel, the files in `public/` are static and `api/usage.js` is a function at `/api/usage`.

| File | What it does |
| --- | --- |
| [`api/usage.js`](api/usage.js) | `GET /api/usage`: the admin check, the date checks, `readUsage()` with its 5-minute cache, the JSON and the CSV |
| [`lib/purpleume.js`](lib/purpleume.js) | The REST client made from `PURPLEUME_API_SECRET`, and the admin passcode |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The page: the free allowance of this billing period, a table by day or month, **Download CSV** |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same function |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-usage-api-node
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `ADMIN_PASSCODE` of at least 12 characters. Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and click **Show**: the last 30 days, the totals, and the free allowance used so far in this billing period. Choose **month** to see months.
5. From a script, with the same passcode:

   ```sh
   curl -H "Authorization: Bearer $ADMIN_PASSCODE" "http://localhost:3000/api/usage?from=2026-12-01&to=2026-12-07"
   ```

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-usage-api-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `ADMIN_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **The request.** `readUsage({ from, to, granularity })` calls `purpleume().usage.get({ from, to, granularity })`, which is `GET /v1/usage?from=...&to=...&granularity=...` with the API key as Bearer token. Both dates are UTC days and both are included. One request covers at most 92 days, so `dateRange()` refuses longer ranges before anything is sent; without dates it asks for the last 30 days.
2. **The rows.** Each row in `data` has a `period` (a day such as `2026-12-08`, or a month such as `2026-12`), `participantMinutes` and `moderationMinutes`, and `totals` sums the range. Participant minutes are all room classes together (audio only, 720p, 1080p). Today's row keeps growing until the day ends in UTC.
3. **The free allowance.** `freeTier` is about the account, across all its projects, for the current billing period: `usedUsd` of `allowanceUsd`, made of `baseAllowanceUsd` and, during the beta, the beta credit (`alphaCreditUsd` in the API, `betaCreditUsd` on the page). It also has the period's start and end, the plan, and on Pro and Business the billable amount and the spending limit. The amounts are strings in US dollars, as the API sends them, and the page shows them as they are.
4. **The cache.** Each range and granularity is kept in memory for 5 minutes. The answer also carries the free allowance, which changes during the day, so past ranges are not kept longer. On Vercel each instance has its own cache.
5. **The CSV.** `GET /api/usage?format=csv` writes `period,participant_minutes,moderation_minutes`, one line per row, for a spreadsheet or for loading into your database.
6. **Who may read it.** The page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. The function compares it with `ADMIN_PASSCODE` in constant time, allows 30 requests a minute per address, and only then calls the API; the API key secret never leaves the server.

## Before you go live

- **A nightly copy.** For reports next to your other numbers, run a job a little after midnight UTC that fetches the day before and upserts one row per day into your database, keyed by the date. Fetching yesterday rather than today gives complete numbers, and an upsert lets you run a day again.
- **Usage per customer.** `usage.get` gives the project's total. To split it by your customers, name rooms after them (`acme--weekly`) and add up `room.finished` [webhooks](https://purpleume.com/docs/webhooks/), which carry `usage.participantMinutes` per room session. Show the API total next to your sum: it is the reference.
- **Alerts.** For a signal on the same day, receive the `usage.free_tier_threshold` webhook, sent at 80 and 100 percent of the free allowance or of a paid plan's spending limit; see [recipe-free-tier-alert](../recipe-free-tier-alert/).
- **One project per key.** `usage.get` reads the project of the API key; the free allowance is the account's. Run one copy per project, or hold a key for each.
- **Your sign-in.** The passcode stands in for your staff accounts. The page shows what the account has used, so keep it to the people who handle billing.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET ...` or `Set ADMIN_PASSCODE to at least 12 characters` | Add the value to `.env` or to the project's environment variables, and restart |
| `Wrong passcode` | Type the passcode again |
| `Ask for at most 92 days at a time` | Choose a shorter range, or ask for several ranges |
| Every row is 0 | No call ran in this project in that range. Usage is per project: check the key's project |
| `unauthorized: ...` | Check that the secret is complete and that the key has not been revoked |
| A call that just ended is missing | The answer is up to 5 minutes old. Wait, or restart the server |

## Test

```sh
npm test
```

runs the function with a fake `fetch` and a made-up secret: a missing or wrong passcode is refused before any REST call, the dates default to the last 30 days and bad ranges are refused before any request, `GET /v1/usage` is called with the API key and the dates, the answer carries the rows, the totals and the free allowance, repeated requests within 5 minutes are answered from the cache, the CSV, and purpleUMe's error codes are passed on. No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [pricing](https://purpleume.com/pricing/).
