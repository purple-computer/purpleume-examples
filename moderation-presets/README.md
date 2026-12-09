# Moderation presets per kind of app, in Node.js

A random chat between strangers, a broadcast to many viewers and a class of known students need different reactions to the same flagged video. This example keeps those reactions as three named presets in [`lib/presets.js`](lib/presets.js), shows what applying each one would change in your purpleUMe project, and applies one with `moderation.updateSettings()` of `@purpleume/server` (`PATCH /v1/moderation/settings`), sending only the fields that differ. The presets live in your repository, so a change to them is reviewed like code; a small command compares the project with a preset from a scheduled CI job.

Reading and changing settings costs nothing. Every preset turns moderation on, which bills moderation minutes for each moderated video track in the project's rooms, and on the Free plan moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=moderation-presets&project-name=moderation-presets&repository-name=moderation-presets&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and an admin passcode. On Vercel, `public/index.html` is a static file and `api/presets.js` is a function.

| File | What it does |
| --- | --- |
| [`lib/presets.js`](lib/presets.js) | The three presets, `view()` with the documented defaults, `diff()`, `toPatch()` (the PATCH body) and `conflicts()` |
| [`api/presets.js`](api/presets.js) | `GET /api/presets`: the live settings and what each preset would change; `POST /api/presets`: applies one, refusing to overwrite a field someone changed meanwhile |
| [`lib/admin.js`](lib/admin.js) | The admin check: the passcode as a Bearer token, a request limit, and purpleUMe's error codes passed on |
| [`public/index.html`](public/index.html) | The admin page: a card per preset with the fields it would change, and **Apply** |
| [`check.mjs`](check.mjs) | For a terminal or CI: exits 1 when the project differs from a preset, applies it with `--apply` |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same function |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## The presets

| | `random-chat` | `broadcast` | `class` |
| --- | --- | --- | --- |
| `sexual` | `disconnect` at 0.7 | `block` | `block` |
| `violence` | `blur` | `block` | `notify` at 0.85 |
| `dangerous` | `notify` | `notify` | `notify` at 0.9 |
| `failMode` | `closed` | `closed` | `open` |
| `mode` | `auto` | `auto` | `auto` |

Thresholds not shown are the default, 0.8. Every preset moderates both `camera` and `screen` and turns `enabled` on. The processing options (`allowTokenOverride`, `allowRemoteProcessing`, `allowExternalProcessing`) are a decision about your users' data rather than about the kind of app, so no preset touches them.

- **Random chat.** Strangers, one to one: a sexual flag removes the publisher from the room, and while video cannot be checked the server holds it back.
- **Broadcast.** One flagged frame would reach every viewer, so the server stops forwarding it (`block`) instead of leaving the blur to each viewer's app. On a paid plan, `fixed` mode samples every second for the whole broadcast.
- **Class.** The students are known and the lesson should go on: sexual is blocked, the rest reaches the teacher as a `moderation` event and webhook, and video keeps flowing while moderation is unavailable.

During the beta `violence` and `dangerous` are less reliable than `sexual`; the [docs](https://purpleume.com/docs/moderation/#categories) suggest `notify` for them until you have seen how they behave with your content. Change the values in `lib/presets.js` to your own policy.

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/moderation-presets
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `ADMIN_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and click **Compare with the project**. Each card lists the fields that applying the preset would change, before and after. Note the values: they are what the project has now.
5. Click **Apply class** and confirm. The page reloads the comparison: the class card now says the project has these settings, and the dashboard shows the same values. Put back the values you noted in the dashboard, or apply another preset.

From a terminal, or a scheduled CI job with the secret in its environment:

```sh
node --env-file=.env check.mjs broadcast          # lists the differences, exits 1 when there are any
node --env-file=.env check.mjs broadcast --apply  # sends them
```

### On Railway

Create a service from your copy of this repository and set its root directory to `moderation-presets`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `ADMIN_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Reading.** `GET /api/presets` calls `moderation.getSettings()`. A category that was never set comes back without a value; `view()` shows it as `notify` at 0.8, its documented default. `diff()` compares the live settings with each preset field by field (`enabled`, `mode`, `failMode`, `sources`, `actions.<category>`, `thresholds.<category>`).
2. **Who may apply.** The page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. `lib/admin.js` compares it in constant time and allows 30 requests a minute per IP address before any REST call; the API key secret never leaves the server.
3. **Applying.** On **Apply** the page sends the preset's name and `base`, the live settings it showed. The function reads the live settings again and `toPatch()` builds the PATCH body from the fields that differ: in `actions` and `thresholds` only the differing categories. Members left out of a PATCH keep their value.
4. **Two admins.** `conflicts()` checks, for each field about to change, whether its live value is still what the page showed. If someone changed it meanwhile, in the dashboard or on another page, the function answers 409 with the live settings and sends nothing; the page compares again. A change to a field the preset does not touch does not block it.
5. **The record.** Each apply is logged as one JSON line with the preset, each field before and after, and the time. `check.mjs` logs the same line with the user that ran it.

Settings apply to every room of the project within seconds; `mode` applies to rooms opened afterwards.

## Before you go live

- **Your sign-in.** The passcode stands in for your admin accounts. Check an admin role with your session in `lib/admin.js`, and log the person instead of `admin`. Keep the group small: applying a preset changes every room of the project.
- **One policy per project.** Settings are per project, not per room. If one app needs two policies, for example public rooms and private rooms, give each its own project and API key, and let your token server pick the project. To moderate only some participants of a project, leave `enabled` off and put `moderation: true` in their tokens.
- **An audit trail.** Store the log line in your database so you can answer who applied which preset and when.
- **Drift.** People can still change settings in the dashboard. Run `check.mjs` on a schedule for each project, with that project's key, and decide whether a difference is reapplied or the preset is updated.
- **Blur depends on the client.** `block` and `disconnect` are carried out by the server; `blur` by each receiving SDK. A program that joins with the Go or Python SDK receives the video unblurred.
- **Fixed mode.** `fixed` needs a paid plan (Pro or above); on the Free plan the API refuses it with `invalid_request`, which the page shows.
- **What moderation covers.** Video only, in three categories. It does not detect child sexual abuse material and does not look at audio or chat. Read [moderation](https://purpleume.com/docs/moderation/) before you choose the values.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set ADMIN_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `Could not load the settings: admin passcode required` | The passcode is wrong. Reload the page and type it again |
| `Not applied: changed by someone else: ...` | Someone changed that field since the page loaded. The page now compares with the live values; apply again if you still want the preset |
| `Not applied: ...fixed...` or `invalid_request` | Fixed mode needs a paid plan |
| `check.mjs` exits 1 in CI | The project differs from the preset: the log lists each field. Apply the preset, or change it in `lib/presets.js` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests of the function with a fake `fetch` that keeps the settings in memory: a missing or wrong passcode is refused before any REST call, each preset's differences are listed with the documented defaults filled in, applying one sends only the differing fields in one `PATCH` and leaves the processing options alone, applying the preset the project already has sends nothing, a field someone changed meanwhile is refused with 409 while a change elsewhere is not, purpleUMe's refusal of `fixed` is passed on, and every preset uses only values the API accepts. No request goes to purpleUMe.

More: [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
