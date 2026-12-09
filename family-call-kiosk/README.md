# Family call kiosk: one tap to answer

A tablet on a stand at a grandparent's home shows a large clock. When a family member calls from the family page on their phone or laptop, the tablet rings and shows who is calling with a big **Answer** button. One tap and the call fills the screen; the only control during the call is **End call**. For a relative who cannot tap, the tablet can answer by itself after ten seconds. Built with Vite, React and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. While the tablet rings, the caller is already in the room on their own, and those minutes count too. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=family-call-kiosk&project-name=family-call-kiosk&repository-name=family-call-kiosk&env=PURPLEUME_API_SECRET,KIOSK_SECRET,FAMILY_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20kiosk%20secret%20of%2024%20or%20more%20characters%2C%20and%20a%20family%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the call that is ringing, and asks for three values: your API key secret, the secret you type into the tablet once, and the passcode the family calls with. On Vercel, Vite builds the two pages and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`src/Kiosk.tsx`](src/Kiosk.tsx) | The tablet (`/kiosk.html`): setup once, the clock, the ringing screen with Answer and Not now, auto-answer, and `RoomProvider` with a `getToken` that reconnects to the same call |
| [`src/KioskCall.tsx`](src/KioskCall.tsx) | The call on the tablet: the caller full screen, the tablet's own camera small, End call; back to the clock when the caller leaves |
| [`src/kiosk-rules.ts`](src/kiosk-rules.ts) | The tablet's screens as plain functions: what a poll changes, the auto-answer countdown, when the caller is gone |
| [`src/device.ts`](src/device.ts) | The ringtone, the screen wake lock, full screen, and asking for the camera and microphone at setup |
| [`src/Family.tsx`](src/Family.tsx), [`src/FamilyCall.tsx`](src/FamilyCall.tsx) | The family page (`/`): is the kiosk on, Call, the ringing and the call, and what happened when it ends |
| [`api/kiosk.js`](api/kiosk.js) | `POST /api/kiosk` with `Authorization: Bearer <KIOSK_SECRET>`: poll, answer, decline, end |
| [`api/call.js`](api/call.js) | `POST /api/call`: the family side; the passcode to start a call, then a seat for its status and tokens |
| [`api/_calls.js`](api/_calls.js) | The ringing service: one call rings at a time, missed after 45 seconds, the kiosk's last poll |
| [`api/_lib.js`](api/_lib.js), [`api/_store.js`](api/_store.js) | The tokens, seats, secrets, and the store (memory on one server, Upstash Redis when its variables are set) |
| [`server.mjs`](server.mjs) | For your computer and for Render: the two pages and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/family-call-kiosk
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `KIOSK_SECRET` of 24 or more characters and a `FAMILY_PASSCODE` of 12 or more, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/kiosk.html, type the kiosk secret and a name for the tablet (the family sees it during the call), and click **Start the kiosk**. Allow the camera and microphone. The clock appears.
5. Open http://localhost:3000 in a private window, type the family passcode and your name, and click **Call**. The kiosk window rings; click **Answer**. Use headphones or mute the speakers, or the two windows will feed back.

Without Upstash, the call that is ringing lives in the memory of the server and is gone when it restarts. `npm run build` checks the types and writes both pages to `dist/`; `npm start` serves `dist/` and the functions without Vite.

### On the tablet

Open `/kiosk.html` of your deployment in the tablet's browser, set it up once, and keep it on power. The settings stay in the browser's storage; after a reload or a restart the tablet asks for one tap on **Tap to start** before it listens for calls, because browsers allow sound and full screen only after a tap. Grant the camera and microphone permanently for your site, pin the browser to the page (Android's app pinning, or a kiosk browser), and turn off the tablet's own sleep timer; the page also holds a screen wake lock while it is visible.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `family-call-kiosk/render.yaml`. Render asks for the secrets and the optional Upstash variables, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. With one instance the memory store is enough.

## How it works

1. **Ringing is your server's job.** purpleUMe connects the call; telling the tablet that someone is calling is done by `api/_calls.js`. The tablet asks `POST /api/kiosk {"action":"poll"}` every three seconds. A poll records when the tablet was last seen and returns the call that is ringing, if any. Polling suits functions on Vercel, which cannot hold a WebSocket open, and a tablet that drops off Wi-Fi comes back with the next poll.
2. **Calling.** The family page sends the passcode and a name to `POST /api/call {"action":"start"}`. The server picks a room (`kiosk-call-` and 16 hex digits), mints the caller's token, and returns it with a "seat": the caller's identity and an HMAC of it with the call. The caller joins the room at once and waits there with their camera on. Only one call rings at a time, and a call that rings for 45 seconds becomes missed.
3. **Answering.** **Answer** asks `POST /api/kiosk {"action":"answer"}` for the tablet's token. The same tap enters full screen and counts as the gesture that lets the browser play the caller's sound. `RoomProvider` gets the token through `getToken`; when the SDK reconnects after the Wi-Fi drops, `getToken` asks the server again for the same call, and nobody at the tablet does anything.
4. **The tokens.** Both sides get the same written-out grants: camera and microphone, subscribe, no messages, and `maxResolution: '720p'`. The tablet's token is only for a call that is ringing or that it answered, and only a request with the kiosk secret gets one.
5. **During the call.** The tablet shows the caller full screen and its own camera small, with **End call** as the only button. Each poll during a call keeps the call open; if the tablet stops polling for 90 seconds, the next call can ring.
6. **The end.** When the caller leaves the room, the tablet goes back to the clock by itself. When the tablet ends the call or declines it (**Not now**), the family page reads it from `status` and shows what happened: answered, declined, missed or ended.
7. **Auto-answer.** A checkbox at setup makes the tablet answer by itself after ten seconds, with the countdown on screen. There is no tap then, so sound and full screen rely on the tap on **Tap to start** after the last reload; test it on the tablet and browser you will use.
8. **Is the kiosk on.** The family page shows whether the tablet polled within the last 30 seconds, so someone notices when it has been unplugged.

## Before you go live

- **Who may call.** `FAMILY_PASSCODE` stands in for your sign-in. Check your own session in `api/call.js` and keep a list of the family members a kiosk accepts. Wrong passcodes are limited to ten per address in ten minutes.
- **More than one kiosk.** This sample runs one kiosk per deployment (identity `kiosk`). For several homes, register each tablet with its own secret, store the secrets hashed, and keep the ringing call per kiosk.
- **The polls.** Every three seconds is about 28,800 requests a day per tablet, each with two or three Redis commands. On Vercel and Upstash, compare that with your plans' limits; a longer `POLL_MS` in `src/kiosk-rules.ts` rings later but costs less. On Render the polls stay inside one process.
- **The kiosk secret.** It is kept in the tablet's browser storage. Anyone with the tablet in their hands can read it; change `KIOSK_SECRET` if a tablet is lost.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give `PURPLEUME_API_SECRET` a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the three values in it |
| `Set PURPLEUME_API_SECRET`, `Set KIOSK_SECRET ...` or `Set FAMILY_PASSCODE ...` | Put the values in `.env` and restart, or add them to the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `The kiosk secret was refused` on the tablet | `KIOSK_SECRET` changed; clear the site's data in the tablet's browser and set it up again |
| `The kiosk is off` or `has not been seen yet` on the family page | The tablet has not polled for 30 seconds: check its power and Wi-Fi, and tap **Tap to start** if it restarted |
| `wrong passcode` | Type the value of `FAMILY_PASSCODE` |
| No ringtone, or **Tap for sound** (**Play sound** on the family page) | The browser held sound back; tap it, and tap **Tap to start** after every reload |
| `unauthorized` | Check that the API key secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions (the secrets, the passcode and its limit, seats, the grants and `maxResolution` of the tokens, one ringing call at a time, missed, declined, answered again after a reconnect, the kiosk's presence) and of the tablet's rules (what a poll changes, the auto-answer countdown, the caller leaving). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [reconnection](https://purpleume.com/docs/reconnection/).
