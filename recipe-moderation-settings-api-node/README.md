# Read and change moderation settings from Node.js

An admin page for your project's moderation, inside your own app. It reads the live settings with `moderation.getSettings()` of `@purpleume/server`, lets an admin choose whether video is moderated by default, the mode, and the action for each category, and sends only the fields that changed with `moderation.updateSettings()` (`PATCH /v1/moderation/settings`). If another admin, or someone in the dashboard, changed one of the same fields since the page loaded, the save is refused and the page shows the live values.

Reading and changing settings costs nothing. Turning moderation on bills moderation minutes for each moderated video track in the project's rooms, and on the Free plan moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-moderation-settings-api-node&project-name=recipe-moderation-settings-api-node&repository-name=recipe-moderation-settings-api-node&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and an admin passcode. On Vercel, `public/index.html` is a static file and `api/settings.js` is a function.

| File | What it does |
| --- | --- |
| [`api/settings.js`](api/settings.js) | `GET /api/settings`: the live settings; `POST /api/settings`: reads them again, refuses a conflicting save, sends only the differences |
| [`lib/settings.js`](lib/settings.js) | `view()` with the documented defaults, `parseForm()`, `changes()` (the PATCH body) and `conflicts()` |
| [`lib/admin.js`](lib/admin.js) | The admin check: the passcode as a Bearer token, a request limit, and purpleUMe's error codes passed on |
| [`public/index.html`](public/index.html) | The admin page: a checkbox, the mode and an action per category, **Save**, and what was sent |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same function |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-moderation-settings-api-node
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `ADMIN_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and click **Load the settings**. Note the values: they are what the project has now.
5. Change **Dangerous** to `blur` and click **Save**. The page shows what was sent, `{"actions": {"dangerous": "blur"}}`, and the dashboard shows the same value. Set it back and save again.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-moderation-settings-api-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `ADMIN_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Reading.** `GET /api/settings` calls `purpleume().moderation.getSettings()`. A category that was never set comes back without a value; `view()` shows it as `notify`, its documented default, and a server without `mode` as `auto`.
2. **Who may change it.** The page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. `lib/admin.js` compares it in constant time and allows 30 requests a minute per IP address before any REST call; the API key secret never leaves the server.
3. **The difference.** On **Save** the page sends `base`, the values it was filled from, and `next`, the form. The function reads the live settings again and `changes()` keeps the members that differ, and in `actions` only the categories that differ. In a `PATCH`, members and categories you leave out keep their value, so thresholds, sources, fail mode and the processing options are never touched.
4. **Two admins.** `conflicts()` compares, for each field about to change, the live value with `base`. If someone changed it meanwhile, the function answers 409 with the live settings and sends nothing; the page fills the form with them and the admin decides again. A change to a different field still goes through.
5. **Applying.** `moderation.updateSettings(patch)` returns the new settings, which go back to the page. The changes reach rooms in progress within seconds; `mode` applies to rooms opened afterwards. Each save is logged as one JSON line with the changes, the values before and after, and the time.

## Before you go live

- **Your sign-in.** The passcode stands in for your admin accounts. Check an admin role with your session in `lib/admin.js`, and log the person instead of `admin`. Keep the group small: a save changes every room of the project.
- **An audit trail.** The log line is the minimum. Store it in your database so you can answer who turned blur off and when.
- **Choosing actions.** Moderation looks at video only, in three categories, and does not detect child sexual abuse material. During the beta `violence` and `dangerous` are less reliable than `sexual`; the docs suggest `notify` for them until you have seen how they behave with your content. Read [moderation](https://purpleume.com/docs/moderation/) first.
- **Blur depends on the client.** `block` and `disconnect` are carried out by the server; `blur` by each receiving SDK. Test old app versions in the field before you rely on it.
- **Fixed mode.** `fixed` needs a paid plan (Pro or above); on the Free plan the API refuses it with `invalid_request`, which the page shows.
- **The other settings.** Thresholds, sources, fail mode and the processing options stay in the dashboard here. Add them to `view()`, `parseForm()`, `changes()` and `conflicts()` in the same way if your admins need them, or keep them in files as in [recipe-moderation-settings-api-python](../recipe-moderation-settings-api-python/).

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set ADMIN_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `Could not load the settings: admin passcode required` | The passcode is wrong. Reload the page and type it again |
| `Not saved: changed by someone else: ...` | Someone changed that field since you loaded the page. The form now shows the live values; choose again and save |
| `Not saved: ...fixed...` or `invalid_request` | Fixed mode needs a paid plan |
| `Nothing changed.` | The live settings already have these values |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests of the function with a fake `fetch` that keeps the settings in memory: a missing or wrong passcode is refused before any REST call, categories never set read as `notify`, only the fields that differ are sent in one `PATCH` and the other settings are untouched, saving the same values sends nothing, a field someone else changed meanwhile is refused with 409 while a change to another field goes through, and purpleUMe's refusal of `fixed` is passed on. No request goes to purpleUMe.

More: [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
