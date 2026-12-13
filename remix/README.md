# A video call with Remix (React Router)

A small team tool: members sign in with a name in the lobby, open a room page, and talk on camera with screen sharing and a participant list. The room route's loader decides whether the member may enter and hands the page a token for that room only; a resource route issues fresh tokens when the SDK reconnects; the browser joins with the Web SDK.

Remix 2 continued as React Router: its framework mode is what the Remix team recommends for new React apps, and Remix 2 apps upgrade to it. This example uses React Router 8 in framework mode. The `remix` package on npm is now a separate framework, Remix 3.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=remix&project-name=remix&repository-name=remix&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, the loaders and actions run as functions.

| File | What it does |
| --- | --- |
| [`app/routes/room.tsx`](app/routes/room.tsx) | `/rooms/:roomId`: the loader checks the session and the room and returns a token; `shouldRevalidate` keeps the call running |
| [`app/routes/api.token.ts`](app/routes/api.token.ts) | `POST /api/token`: a resource route whose action returns a fresh token, for `getToken` |
| [`app/routes/lobby.tsx`](app/routes/lobby.tsx) | The lobby form: its action signs in with a name and redirects to the room |
| [`app/call.tsx`](app/call.tsx) | The call: connects with `@purpleume/rtc` in an effect, shows tiles and a participant list, shares the screen, leaves on unmount |
| [`app/session.server.ts`](app/session.server.ts), [`app/rooms.server.ts`](app/rooms.server.ts) | The cookie session, in place of your sign-in, and who may enter which room and with which grants |
| [`app/routes/healthz.ts`](app/routes/healthz.ts) | `GET /healthz` for the platform's health check |
| [`server.mjs`](server.mjs) | The production server: the static files and React Router, behind a proxy that ends HTTPS |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/remix
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

Two tabs of the same window share the cookie, so they are the same person, and the second tab replaces the first in the call. `npm run build` and `npm start` run the production server on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `remix/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The lobby.** The form posts to the lobby's action. It checks the room and the name, stores a user id and the name in a signed cookie session (`createCookieSessionStorage`), and redirects to `/rooms/<room>`.
2. **The loader.** The room route's loader reads the session and redirects to the lobby without one, checks with `mayEnter` that the member may enter this room, and returns a token for the room `rr-<room>` with the user id as identity. It allows the camera, the microphone and a screen share, and no messages. The token travels in the loader data, never in the URL.
3. **The server boundary.** The secret is read only in `session.server.ts` and `rooms.server.ts`. React Router keeps `.server` modules out of the browser bundle and stops the build if browser code imports one.
4. **The call.** `call.tsx` reads the token from the loader data and calls `Room.connect(token, { getToken })` in `useEffect`, which runs only in the browser, after hydration. It publishes the camera and the microphone. The `Room` changes in place, so the component re-renders after each participant and track event; each `<video>` gets its track from `track.attach`.
5. **Fresh tokens.** `getToken` posts to the resource route `/api/token`. Its action repeats the session and room checks and returns only a token, for the same identity. The loader's token is used for the first connect only.
6. **Revalidation.** React Router runs loaders again after any action on the page. `shouldRevalidate` on the room route skips that while the room stays the same, so a new token never restarts the call.
7. **Leaving.** The effect's cleanup disconnects, so **Leave**, the back button and any navigation away from the room end the call. The `Call` component is keyed by room, so moving to another room joins that one.

## Before you go live

- **Your sign-in.** Anyone who types a name gets a session here. Replace the lobby's action and `session.server.ts` with your sign-in, and `mayEnter` with membership from your database.
- **Who may speak.** For members who may only watch, mint the token with `publish: false` in `rooms.server.ts` and hide the buttons when `room.localParticipant.permissions.canPublish` is false.
- **A session secret of your own.** The cookie key is derived from the API key secret, so the example needs no second secret. Use a session secret of its own, so that rotating the API key does not sign everyone out.
- **Limits.** Add rate limiting in front of the lobby's action and `/api/token`, and set a spending limit in the dashboard.
- **Check the bundle.** After `npm run build`, search `build/client` for `pum_sk_` once. It must not appear.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `500 Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| Back at the lobby after Join | The session cookie was not stored. On `npm start` over `http://`, use `localhost`, not another host name: the cookie is `Secure` in production |
| `The token was refused` | Check that the secret is complete and that the key has not been revoked |
| `Left the room: replaced` | The same person joined in another tab. Use a private window for the second person |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the loader (the token for a member, the redirect without a session, 403 for a bad room, a forged cookie), `shouldRevalidate`, the resource route (the same identity as the loader, 401 and 403) and the lobby's action. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
