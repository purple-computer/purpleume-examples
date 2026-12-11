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

The port comes from `PORT` in `.env` (3000 when it is not set). If the server says `Port 3000 is already in use (EADDRINUSE)`, set for example `PORT=3001` and open http://localhost:3001.

## How it works

1. The page asks your server for a token. The server signs it with the API key secret, which never leaves the server.
2. `Room.connect(token)` joins the room named in the token. The room starts when the first person joins and ends when the last one leaves.
3. Each tab publishes its camera and microphone. The other tab receives a `trackSubscribed` event and adds the track to the page.

## Before you use it in your application

`/token` gives a token to anyone who asks, so this server listens on your computer only, and `/token` also refuses requests that came through a tunnel or a proxy. Do not publish this server: anyone who could reach `/token` could join your room under any name, on your bill. In your application, check who is signed in and decide the room and the identity on the server.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## On a VM, in a container or on another machine

The server listens on `127.0.0.1` only, so a browser on another machine cannot open it directly, and `/token` refuses requests that arrive through a proxy. Keep it that way and bring the port to your own computer instead, so that the browser still opens `http://localhost:3000`:

| Where the server runs | What to do |
| --- | --- |
| A remote machine or a VM you reach with SSH | `ssh -L 3000:127.0.0.1:3000 user@host`, then open http://localhost:3000 on your computer |
| VS Code Remote, Codespaces or a dev container | Forward port 3000 in the **Ports** panel and open the `localhost` address it gives |
| WSL 2 | Open http://localhost:3000 in the Windows browser; WSL forwards `localhost` |
| A Docker container | Run the example on the host instead, or start the container with `--network host` (Linux). A published port (`-p 3000:3000`) does not reach a server that listens on `127.0.0.1` inside the container |

## If it does not work

| What you see | What to do |
| --- | --- |
| `unauthorized` | Check that `.env` has the complete secret and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for `localhost` in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/); the page shows the link too. A proxy, a firewall or a VPN may be blocking WebSocket connections |
| `Port 3000 is already in use (EADDRINUSE)` in the terminal | Set another `PORT` in `.env` and open that port |
| The page does not open from another machine | See [On a VM, in a container or on another machine](#on-a-vm-in-a-container-or-on-another-machine) |
| `this example answers this computer only` | The request came through a tunnel or a proxy. Open the page on `localhost`, as in the section above |

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
