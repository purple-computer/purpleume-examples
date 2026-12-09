# A video call in Nuxt with a token server route

A Nuxt app that holds both halves of a video call. A Nitro server route, [`server/api/token.post.ts`](server/api/token.post.ts), signs the connection token with the API key secret from private runtime config, and a client-only component, [`CallRoom.client.vue`](app/components/CallRoom.client.vue), joins the room with the Web SDK. A second route receives `participant.joined` and `participant.left` webhooks. Everything deploys as one project.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=nuxt&project-name=nuxt&repository-name=nuxt&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for your API key secret. Nitro detects Vercel and builds the server routes as functions. Add `PURPLEUME_WEBHOOK_SECRET` later if you use the webhook route.

| File | What it does |
| --- | --- |
| [`app/pages/index.vue`](app/pages/index.vue) | The join form, rendered on the server like any page |
| [`app/pages/call/[room].vue`](app/pages/call/[room].vue) | `/call/<room>`: reads the room from the route and renders `CallRoom` |
| [`app/components/CallRoom.client.vue`](app/components/CallRoom.client.vue) | Browser only: the controls, the status and the grid |
| [`app/composables/useCall.ts`](app/composables/useCall.ts) | Connects with `@purpleume/rtc` using a token from `$fetch`, publishes, turns room events into refs, leaves on unmount |
| [`app/components/ParticipantTile.vue`](app/components/ParticipantTile.vue) | One participant: attaches their tracks to a `<video>` and an `<audio>` |
| [`server/api/token.post.ts`](server/api/token.post.ts), [`server/lib/tokens.ts`](server/lib/tokens.ts) | `POST /api/token`: limits requests per IP address, checks the room and the name, signs a token with `@purpleume/server` |
| [`server/api/webhooks.post.ts`](server/api/webhooks.post.ts), [`server/lib/webhooks.ts`](server/lib/webhooks.ts) | `POST /api/webhooks`: verifies the signature on the raw body, handles each event id once, records joins and leaves |
| [`server/utils/purpleume.ts`](server/utils/purpleume.ts) | The secrets from runtime config, and the token signer |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Nitro Node server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22.3 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/nuxt
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the dev server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` writes the server to `.output/`; `npm start` runs it as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `nuxt/render.yaml`. Render asks for the secrets, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Private runtime config.** `nuxt.config.ts` declares `purpleumeApiSecret` and `purpleumeWebhookSecret` at the top level of `runtimeConfig`, not under `public`, so only server code can read them. They are set from `NUXT_PURPLEUME_API_SECRET`, or from `PURPLEUME_API_SECRET` like the other examples.
2. **Client only.** Nuxt renders pages on the server first, and the SDK needs browser APIs such as `getUserMedia`. `CallRoom.client.vue` has the `.client` suffix, so Nuxt renders it in the browser only and the server never imports `@purpleume/rtc`. A visit to `/call/<room>` without a name redirects to the form.
3. **The token.** `useCall` calls `$fetch('/api/token', { method: 'POST', body })`. The route reads the body with `readBody`, makes a new identity (`guest-<uuid>`) and signs a token for the room `nuxt-<room>` that allows the camera and the microphone and nothing else.
4. **The composable.** `useCall` runs `Room.connect(token, { getToken })`, publishes the camera and the microphone, and on every participant and track event rebuilds a list of tiles. The room is held in a `shallowRef` and the list is replaced, so Vue does not wrap the SDK's objects in deep proxies. `onBeforeUnmount` leaves the room, so **Leave**, the back button and any navigation away from the call page leave it.
5. **Reconnecting.** The route also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token, `getToken` sends the seat back and gets a token for the same identity.

## Webhooks

`server/api/webhooks.post.ts` reads the body with `readRawBody(event, false)`, because `readBody` would parse and re-encode it and the signature would no longer match. `verifyWebhookRequest` checks the `Purpleume-Signature` header; a delivery that fails gets 400. Each event id is handled once (deliveries can repeat). `participant.joined` and `participant.left` update an in-memory map of who is in which room and print a line:

```
Ana joined nuxt-lobby
Ana left nuxt-lobby (left, 42 s)
```

To receive them, add an endpoint in the dashboard with the URL `https://<your host>/api/webhooks`, choose the participant events, and set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET`. On your computer, use a tunnel to reach the dev server.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the app, for any room name, within the request limit. Check the user from your session (for example `nuxt-auth-utils`) in `server/api/token.post.ts`, decide whether they may enter this room, and take the identity from the user id.
- **Webhook state.** The event ids and the presence map live in memory, so they are lost on restart and not shared between instances. Keep them in your database.
- **IP addresses.** The token route takes the client's address with `getRequestIP(event, { xForwardedFor: true })`, which is right behind Vercel's and Render's proxies. Running the Node server directly on the internet, a client could write that header itself; drop `xForwardedFor` there.
- **The request limit.** The limit is counted in memory, per instance, so it slows a script down but does not stop one. Add your platform's rate limiting, and set a spending limit in the dashboard.
- **The secret.** Do not put it under `runtimeConfig.public` or in a `NUXT_PUBLIC_` variable: those reach the browser.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `The token was refused` | Check that the secret is complete and that the key has not been revoked |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `window is not defined` or `navigator is not defined` during server rendering | The SDK was imported outside a `.client` component; import it only from `CallRoom.client.vue` and what it uses |
| Webhooks answer 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the secret of that endpoint, and that nothing in front of the server rewrites the body |
| Webhooks answer 500 | Set `PURPLEUME_WEBHOOK_SECRET` |

## Test

```sh
npm test
```

runs the tests of the token logic (the room and name checks, the identity and grants in the token, seats, the request limit), of the webhook handler with deliveries signed in the test (a join and a leave, a repeated delivery, a wrong signature, a changed body, a missing secret) and of the composable's tile and error helpers. No request goes to purpleUMe. `npm run typecheck` runs `nuxt typecheck`.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
