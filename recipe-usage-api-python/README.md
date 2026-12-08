# Read usage from Python

Your project's usage in your own tools, from a FastAPI server. `read_usage()` in [`app.py`](app.py) calls `usage.get(from_date=..., to_date=..., granularity="day")` of the [`purpleume`](https://pypi.org/project/purpleume/) package: participant minutes and moderation minutes per day or per month, and how much of the account's free allowance the current billing period has used, in dollars. A page shows them with a CSV download, and `GET /api/usage` returns them as JSON for a dashboard or a notebook.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Reading usage costs nothing. The Free plan includes a $50 free allowance in each billing period, plus a $50 beta credit during the beta; the page shows the amounts the API reports for your account's current period. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-usage-api-python&project-name=recipe-usage-api-python&repository-name=recipe-usage-api-python&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-usage-api-python%23run-it)

The button copies this folder to your GitHub account and asks for two values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | `read_usage()`, `GET /api/usage` (JSON), `GET /api/usage.csv`, the date checks and the admin check, `GET /healthz` |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The page: the free allowance of this billing period, a table by day or month, **Download CSV** |
| [`test_app.py`](test_app.py) | Tests of the passcode, the dates, the JSON and the CSV |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-usage-api-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `ADMIN_PASSCODE` of at least 12 characters. Start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000, type the passcode and click **Show**: the last 30 days, the totals, and the free allowance used so far in this billing period. Choose **month** to see months.
5. From a script, with the same passcode:

   ```sh
   curl -H "Authorization: Bearer $ADMIN_PASSCODE" "http://localhost:3000/api/usage?from=2026-12-01&to=2026-12-07"
   ```

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-usage-api-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `ADMIN_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **The request.** `read_usage(start, end, granularity)` calls `client.usage.get(from_date=start, to_date=end, granularity=granularity)`, which is `GET /v1/usage?from=...&to=...&granularity=...`. Both dates are UTC days and both are included. One request covers at most 92 days, so `date_range()` refuses longer ranges before anything is sent; without dates it asks for the last 30 days.
2. **The rows.** Each row has a `period` (a day such as `2026-12-08`, or a month such as `2026-12`), `participant_minutes` and `moderation_minutes`, with totals for the range. Participant minutes are all room classes together (audio only, 720p, 1080p). Today's row keeps growing until the day ends in UTC.
3. **The free allowance.** `free_tier` is about the account, across all its projects, for the current billing period: `used_usd` of `allowance_usd`, made of `base_allowance_usd` and, during the beta, the beta credit (`alpha_credit_usd` in the SDK). It also has the period's start and end, the plan, and on Pro and Business the billable amount and the spending limit. The amounts are strings in US dollars, as the API sends them, and the page shows them as they are.
4. **The CSV.** `GET /api/usage.csv` writes `period,participant_minutes,moderation_minutes`, one line per row, for a spreadsheet or for loading into your database.
5. **Who may read it.** The page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. The `admin` dependency compares it with `ADMIN_PASSCODE` in constant time before any REST call; the API key secret never leaves the server.

## Before you go live

- **A nightly copy.** For reports next to your other numbers, run a job a little after midnight UTC that fetches the day before and upserts one row per day into your database, keyed by the date. Fetching yesterday rather than today gives complete numbers, and an upsert lets you run a day again.
- **Keep the raw answer.** Store the JSON of each response with the parsed values, so a measure you decide to report later can be rebuilt from history.
- **Alerts.** For a signal on the same day, receive the `usage.free_tier_threshold` [webhook](https://purpleume.com/docs/webhooks/), sent at 80 and 100 percent of the free allowance or of a paid plan's spending limit.
- **One project per key.** `usage.get` reads the project of the API key; the free allowance is the account's. Run one copy per project, or hold a key for each.
- **Your sign-in.** The passcode stands in for your staff accounts. The page shows what the account has used, so keep it to the people who handle billing.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Type the passcode again |
| `Ask for at most 92 days at a time` | Choose a shorter range, or ask for several ranges |
| Every row is 0 | No call ran in this project in that range. Usage is per project: check the key's project |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a fake REST client and a made-up secret: the routes refuse a missing or wrong passcode before any REST call, the dates default to the last 30 days and bad ranges are refused before any request, the JSON carries the rows, the totals and the free allowance as the SDK parses them, months, and the CSV. No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [pricing](https://purpleume.com/pricing/).
