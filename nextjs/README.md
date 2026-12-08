# Next.js: a video call with the App Router

One Next.js application: the page, the token endpoint and the webhook receiver, in TypeScript.

| File | What it does |
| --- | --- |
| [`app/call/call.tsx`](app/call/call.tsx) | Client Component: joins the room, publishes the camera and microphone, and shows everyone with `@purpleume/rtc` |
| [`app/api/token/route.ts`](app/api/token/route.ts) | Route Handler: signs a connection token for the signed-in user with `@purpleume/server` |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts) | Route Handler: verifies and logs webhooks (optional) |
| [`lib/session.ts`](lib/session.ts) | A cookie with a name and a random id, in place of your sign-in |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/nextjs
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, and join in both. Use headphones or mute the speakers, or the two windows will feed back.

Two tabs of the same window share the cookie, so they are the same person, and the second tab replaces the first in the call.

## How it works

1. The form on the first page is a Server Action. It stores the name and a random id in a cookie and opens `/call`.
2. `call.tsx` asks `/api/token` for a token. The server decides the room and the identity, and signs the token with the API key secret, which never reaches the browser.
3. An effect calls `Room.connect(token)`, and its cleanup leaves the room. This matters in development, where React's Strict Mode runs every effect twice.
4. The `Room` object changes in place, so the component renders again when the room sends an event. `<Media>` attaches a track to its `<video>` or `<audio>` element.

## Webhooks (optional)

purpleUMe can tell your server when people join and leave, when moderation flags a video, and when the account's moderation is paused or resumes.

1. Open a tunnel to port 3000 that forwards only the path `/api/webhooks/purpleume`, or deploy the application once your own sign-in replaces `lib/session.ts`. The address must be public and start with `https://`. Publishing this example as it is lets anyone who opens it sign in under any name and join your room, on your bill.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume`.
3. Put its signing secret (`whsec_...`) in `.env.local` as `PURPLEUME_WEBHOOK_SECRET` and restart. The events appear in the server's log.

## Before you use it in your application

- Replace `lib/session.ts` with your own sign-in. Anyone who opens this example can join, and the cookie is not signed, so `npm run dev` and `npm start` listen on your computer only.
- Keep the Route Handlers on the Node.js runtime, which is the default. `@purpleume/server` uses `node:crypto` and does not run on the Edge runtime.
- Do not give the secret a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.
- Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `the server has no API key` | Create `.env.local` with `PURPLEUME_API_SECRET` and restart |
| `unauthorized` | Check that `.env.local` has the complete secret and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for `localhost` in the browser |
| `Left the room: replaced` | The same person joined in another tab. Use a private window for the second person |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
