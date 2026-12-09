# A video call in SvelteKit with a +server.ts endpoint

One SvelteKit app: a join form that signs the visitor in with a name, a call page at `/call/<room>`, and an endpoint, [`src/routes/api/token/+server.ts`](src/routes/api/token/+server.ts), that signs connection tokens for whoever [`hooks.server.ts`](src/hooks.server.ts) has put in `event.locals`. The page joins the room in the browser and shows a tile per participant, with **Mute**, **Camera off**, **Leave** and each participant's connection quality.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=sveltekit&project-name=sveltekit&repository-name=sveltekit&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server.

| File | What it does |
| --- | --- |
| [`src/routes/api/token/+server.ts`](src/routes/api/token/+server.ts) | `POST /api/token`: 401 without a signed-in user, 403 for a room they may not enter, otherwise a token signed with `@purpleume/server` |
| [`src/hooks.server.ts`](src/hooks.server.ts) | Reads the signed session cookie and sets `event.locals.user` |
| [`src/routes/+page.server.ts`](src/routes/+page.server.ts), [`+page.svelte`](src/routes/+page.svelte) | The join form: a form action that sets the session cookie and redirects to the call |
| [`src/routes/call/[room]/+page.svelte`](src/routes/call/[room]/+page.svelte) | The call page: creates the call in `onMount`, leaves in its cleanup |
| [`src/lib/call.svelte.ts`](src/lib/call.svelte.ts) | The call as runes: connects with `@purpleume/rtc`, and keeps tiles, mute and connection state in `$state` |
| [`src/lib/Tile.svelte`](src/lib/Tile.svelte) | One participant's tile. The tracks go through `$derived`, so a tile rebuilt by a room event keeps its video attached |
| [`src/lib/attach.ts`](src/lib/attach.ts) | `{@attach track(t)}`: attaches a track to the element it is on, and detaches it when the track changes |
| [`src/lib/server/session.ts`](src/lib/server/session.ts), [`rooms.ts`](src/lib/server/rooms.ts) | The signed cookie, in place of your sign-in, and who may enter which room |
| [`src/env.ts`](src/env.ts) | Declares `PURPLEUME_API_SECRET` as a private variable read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

Two tabs of the same window share the cookie, so they are the same person, and the second tab replaces the first in the call.

`npm run build` writes the Node.js server to `build/`. To run it on your computer with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`: `adapter-node` assumes `https://` and otherwise refuses the join form as a cross-site submission.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `sveltekit/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Signing in.** The join form posts to a form action. It checks the room and the name, then sets an `httpOnly` cookie with a user id, the name and an HMAC of both, and redirects to `/call/<room>`. The cookie key is derived from the API key secret, so the example needs no second secret.
2. **Locals.** `hooks.server.ts` runs on every request, checks the cookie's HMAC and puts the user in `event.locals.user`. A changed cookie is ignored.
3. **The token.** The call page posts the room to `/api/token`. The endpoint answers 401 without `locals.user`, checks with `mayEnter` that this user may enter this room, and signs a token for the room `sk-<room>` with the user id as identity, allowing the camera and the microphone and nothing else. The browser never sends an identity.
4. **The secret.** `src/env.ts` declares `PURPLEUME_API_SECRET`, and server files import it from `$app/env/private`. SvelteKit refuses to build if code that runs in the browser imports that module, and it reads the value when the server starts, so neither the build nor the image contains it.
5. **The call.** SvelteKit also renders the call page on the server, so the page creates the call in `onMount`, which runs in the browser only. `Call` calls `Room.connect(token, { getToken })`, publishes the camera and the microphone, and on every participant, track and `connectionQuality` event replaces its `tiles`. They are `$state.raw`: replaced, never mutated, and never wrapped in a proxy, so the SDK's tracks reach `track.attach` as they are. Each `Tile` reads its camera and microphone through `$derived`, which changes only when the track itself changes: without it, every new `tiles` would detach and attach the same video again, and it would go blank for a moment.
6. **Leaving.** A client-side navigation does not reload the page, so the call would keep running. The function `onMount` returns calls `leave()`, so **Leave**, the back button and any link away from the page end the call.
7. **Reconnecting.** `getToken` posts to the same endpoint; the cookie brings back the same identity.

## Before you go live

- **Your sign-in.** Anyone who types a name gets a session here. Replace the form action and `session.ts` with your sign-in, and `mayEnter` in `rooms.ts` with your rule for who may enter which room.
- **A session secret of your own.** Derive the cookie key from a secret of its own, so that rotating the API key does not sign everyone out.
- **Limits.** Add rate limiting in front of `/api/token`, and set a spending limit in the dashboard.
- **The secret.** Keep `PURPLEUME_API_SECRET` private in `src/env.ts`. Do not mark it `public`, and do not use `$app/env/public` for it.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Sign in first` | The session cookie is missing or was changed. Open the join form again |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address, or `PROTOCOL_HEADER` and `HOST_HEADER` |
| `The token was refused` | Check that the secret is complete and that the key has not been revoked |
| `Left the room: replaced` | The same person joined in another tab. Use a private window for the second person |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the endpoint (401, 403, the identity and grants in the token), the hook, the signed cookie, the join action and the call page's redirect. No request goes to purpleUMe. `npm run typecheck` runs `svelte-check`.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
