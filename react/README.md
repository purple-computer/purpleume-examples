# React: a video call between two tabs

A Vite + React application in TypeScript with the hooks and components of [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), and a small Node.js token server.

| File | What it does |
| --- | --- |
| [`src/App.tsx`](src/App.tsx) | Joins the room by mounting `RoomProvider`, and leaves by unmounting it |
| [`src/Call.tsx`](src/Call.tsx) | Publishes the camera and microphone, shows everyone with `VideoTrack`, and has the camera, mute and leave buttons |
| [`server/token-server.mjs`](server/token-server.mjs) | Signs connection tokens with `@purpleume/server` |
| [`vite.config.ts`](vite.config.ts) | Forwards `/token` from the page to the token server |
| [`dev.mjs`](dev.mjs) | Starts the token server and the Vite dev server with one command |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the token server and the page:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173 in two tabs and click **Join** in both. Use headphones or mute the speakers, or the two tabs will feed back.

`npm run build` checks the types and writes the page to `dist/`.

## How it works

1. **Join** mounts `<RoomProvider getToken={getToken}>`, which joins the room. `getToken` asks `/token`; the Vite dev server forwards the request to `server/token-server.mjs`, which signs the token with the API key secret. The secret never reaches the browser.
2. Once the room is joined, `Call` starts the camera and the microphone with `useCamera()` and `useMicrophone()`.
3. `useParticipants()` returns everyone, you first, and a tile for each. A participant who changed is a new object, so a tile wrapped in `memo` is drawn again only when that person changed. `<RoomAudio />` plays everyone else's microphone.
4. **Stop camera** unpublishes the camera, so its light goes off and the other tab shows **Camera off**. **Mute** keeps the microphone published and sends nothing; the other tab shows **Muted**. When the server mutes your microphone (for example a host, through the REST API), `mutedByServer` from `useMicrophone()` is true and the button gives way to **Microphone muted by the server**: only the server can lift that mute, and unmuting fails with `forbidden` meanwhile.
5. **Leave** calls `disconnect()` from `useRoom()`, and `onDisconnected` takes the page back to the **Join** button. Unmounting the provider would leave the room too.

`VideoTrack` blurs or blacks out a video that moderation flagged, your own preview included, and the tile says why. While the account's moderation is paused (for example the Free plan's monthly limit), video plays without being checked and the tile says **Not checked by moderation (paused)**. See [Moderation](https://purpleume.com/docs/moderation/).

## Before you use it in your application

`/token` gives a token to anyone who asks, so the token server and the dev server listen on your computer only, and `/token` also refuses requests that came through a tunnel or a proxy. Do not publish this server: anyone who could reach `/token` could join your room under any name, on your bill. In your application, serve `dist/` and a token route from your own server, check who is signed in, and decide the room and the identity on the server.

Do not give the secret a name that starts with `VITE_`. Vite puts those values in the page's code.

Keep the CSS `filter` of the video element free. The SDK hides a flagged video with it, so put your own filter on an element around `VideoTrack`.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `unauthorized` | Check that `.env` has the complete secret and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for `localhost` in the browser |
| `Left the room: replaced` | The same identity joined somewhere else. Each tab picks its own, so reload the tab |
| `Port 5173 is already in use` or `EADDRINUSE` | Set another `PORT` or `TOKEN_PORT` in `.env` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
