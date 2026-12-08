# Read and change moderation settings from Python

Your project's moderation settings kept in files, and applied from a page or from CI. The files in [`presets/`](presets/) hold the action and the threshold per category; [`app.py`](app.py) reads the live settings with `moderation.get_settings()` of the [`purpleume`](https://pypi.org/project/purpleume/) package, works out what differs from a preset, and sends only that with `moderation.update_settings()` (`PATCH /v1/moderation/settings`). On-call staff switch presets from a page; [`settings.py`](settings.py) shows the difference on a pull request and applies it on merge.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Reading and changing settings costs nothing. Turning moderation on bills moderation minutes for each moderated video track in the project's rooms, and on the Free plan moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-moderation-settings-api-python&project-name=recipe-moderation-settings-api-python&repository-name=recipe-moderation-settings-api-python&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-moderation-settings-api-python%23run-it)

The button copies this folder to your GitHub account and asks for two values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | The `Preset` model, `changes()`, `apply_changes()`, `GET /api/settings`, `GET /api/presets/{name}/changes`, `POST /api/presets/{name}/apply`, the admin check, `GET /healthz` |
| [`presets/standard.json`](presets/standard.json), [`presets/strict.json`](presets/strict.json) | Two presets: blur sexual content and notify the rest; or block and blur at lower thresholds, with fail mode closed |
| [`settings.py`](settings.py) | `show`, `diff <file>` and `apply <file>` from a terminal or CI |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The page: the settings now, a preset, **Preview the changes**, **Apply** |
| [`test_app.py`](test_app.py) | Tests of the preset files, the differences, the passcode, the page's API and `settings.py` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-moderation-settings-api-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `ADMIN_PASSCODE` of at least 12 characters. Save what the project has now, so you can go back to it:

   ```sh
   python settings.py show > presets/before.json
   ```

4. Start the server with `python app.py`, open http://localhost:3000, type the passcode and click **Show the settings**. Choose `strict` and click **Preview the changes**: only the fields that differ are listed. **Apply** sends them. Choose `before` and apply it to go back.
5. The same from a terminal:

   ```sh
   python settings.py diff presets/strict.json     # what would change; nothing is sent
   python settings.py apply presets/before.json
   ```

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-moderation-settings-api-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `ADMIN_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **The files.** A preset uses the names of the REST API: `enabled`, `actions` and `thresholds` per category (`sexual`, `violence`, `dangerous`), `sources`, `failMode` and `mode`. A member left out of the file is not compared and not changed. The `Preset` Pydantic model refuses an unknown member, category or action and a threshold outside 0.5 to 0.99, so a typo fails before any request.
2. **Reading.** `moderation.get_settings()` returns the live settings. A category that was never set comes back without a value; `as_preset()` gives it the documented default (`notify`, 0.8), and sources default to both. `settings.py show` prints the result in the same shape as a preset file.
3. **The difference.** `changes(live, preset)` keeps the members whose value differs, and in `actions` and `thresholds` only the categories that differ. **Preview the changes** and `settings.py diff` show it without sending anything.
4. **Applying.** `apply_changes()` sends one `moderation.update_settings(...)` with only those members. In a `PATCH`, members and categories you leave out keep their value. The changes reach rooms in progress within seconds; `mode` applies to rooms opened afterwards. Each change is written as one JSON line with the preset and who applied it.
5. **Who may change it.** The page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. The `admin` dependency compares it with `ADMIN_PASSCODE` in constant time before any REST call; the API key secret never leaves the server.
6. **In CI.** Run `python settings.py diff presets/production.json` on pull requests so reviewers see what would change, and `apply` on the main branch, with `PURPLEUME_API_SECRET` from the CI's secrets.

## Before you go live

- **Changes made by hand.** The dashboard can still change the settings. Run `diff` on a schedule as well, so a change made there shows up instead of being overwritten at the next deploy.
- **Choosing actions and thresholds.** Moderation looks at video only, in three categories. It does not detect child sexual abuse material, and its models make mistakes in both directions; a flag is a score above a threshold. Read [moderation](https://purpleume.com/docs/moderation/) before you write a preset.
- **Fail mode.** `failMode: closed` stops moderated video while it cannot be analysed, for example when the Free plan's monthly limit is used up. Pick it per preset deliberately.
- **Fixed mode.** `mode: fixed` needs a paid plan (Pro or above); on the Free plan the API refuses it.
- **Your sign-in.** The passcode stands in for your staff accounts. Check an on-call role in the `admin` dependency, and log the person instead of `admin`.
- **The other settings.** `allowTokenOverride`, `allowRemoteProcessing` and `allowExternalProcessing` are left to the dashboard here. Add them to the `Preset` model if you want them in files too.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Type the passcode again |
| `presets/x.json: ...` or `validation error` from `settings.py` | The file has an unknown member, category or action, or a threshold outside 0.5 to 0.99 |
| `invalid_request` when applying `mode: fixed` | Fixed mode needs a paid plan |
| `No changes` | The live settings already match the preset |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a fake REST client and a made-up secret: the shipped presets are valid and mistakes in a preset fail, categories never set read as the defaults, only the differences are sent, the routes refuse a missing or wrong passcode, preview sends nothing, applying twice sends one `PATCH`, and `settings.py` saves the settings and puts them back. No request goes to purpleUMe.

More: [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
