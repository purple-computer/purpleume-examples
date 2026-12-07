# Quickstart: a video call between two tabs

A small Node.js server and one web page, without a framework or a bundler.

| File | What it does |
| --- | --- |
| [`server.mjs`](server.mjs) | Serves the page and signs connection tokens with `@purpleume/server` |
| [`public/app.js`](public/app.js) | Joins the room, publishes the camera and microphone, and shows everyone else with `@purpleume/rtc` |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/quickstart
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm start
   ```

4. Open http://localhost:3000 in two tabs and click **Join** in both. Use headphones or mute the speakers, or the two tabs will feed back.

## How it works

1. The page asks your server for a token. The server signs it with the API key secret, which never leaves the server.
2. `Room.connect(token)` joins the room named in the token. The room starts when the first person joins and ends when the last one leaves.
3. Each tab publishes its camera and microphone. The other tab receives a `trackSubscribed` event and adds the track to the page.

## Before you use it in your application

`/token` gives a token to anyone who asks, so this server listens on your computer only, and `/token` also refuses requests that came through a tunnel or a proxy. Do not publish this server: anyone who could reach `/token` could join your room under any name, on your bill. In your application, check who is signed in and decide the room and the identity on the server.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `unauthorized` | Check that `.env` has the complete secret and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for `localhost` in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
