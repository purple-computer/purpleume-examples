# WHEP viewer: watch a room without an SDK

A web page that plays a room over WHEP with the browser's own `RTCPeerConnection` and `fetch`, and a small Node.js server that signs tokens which can watch but not publish. The same requests work from any player that speaks WHEP.

| File | What it does |
| --- | --- |
| [`public/viewer.js`](public/viewer.js) | Plays the room: one `POST` with the offer, one `DELETE` to stop. No SDK |
| [`server.mjs`](server.mjs) | Serves the pages and signs the tokens with `@purpleume/server` |
| [`public/camera.js`](public/camera.js) | Publishes a camera into the room with `@purpleume/rtc`, so that there is something to watch |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/whep-viewer
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm start
   ```

4. Open http://localhost:3000 and click **Watch**. The page connects and waits for someone to publish.
5. Open http://localhost:3000/camera in another tab and click **Start camera**. The viewer shows the camera within a second. Click **Play sound** to hear it; use headphones, or the tabs will feed back.

## How it works

1. The viewer asks the server for a token. The token names the room `whep-demo` and an identity made up by the server, and its grants are `publish: false, subscribe: true`. WHEP allows one session per identity, so every viewer gets its own.
2. The page creates an `RTCPeerConnection` with one video and one audio transceiver, both `recvonly`, and waits until the browser has gathered its ICE candidates.
3. It sends the SDP offer to `https://global.rtc.purpleume.com/whep` with `Content-Type: application/sdp` and `Authorization: Bearer <token>`. The answer is `201 Created` with the SDP answer as the body and the session's URL in the `Location` header.
4. The video and audio sections play the first participant who publishes both. When that participant stops, the sections wait and pick up the next one by themselves, without a new offer.
5. **Stop watching** sends `DELETE` to the `Location` URL, which needs no token, and closes the connection after the answer. Closing the page does the same.
6. If the connection fails, the page starts a new session after 1, 2, 4 ... up to 30 seconds. After `401` or `403` it stops, because trying again does not help.

The endpoint must be the one of the token's region. Tokens signed by `@purpleume/server` without a `region` are for `global`, and purpleUMe places the room.

## Before you use it in your application

- `/viewer-token` and `/camera-token` give a token to anyone who asks, so this server listens on your computer only, and both also refuse requests that came through a tunnel or a proxy. Do not publish this server: anyone who could reach it could watch, or publish into, the room, on your bill. In your application, check who may watch, and decide the room and the identity on the server.
- Every viewer is a participant: it is counted, limited and billed like one, and others see it join. Send `DELETE` when playback stops. A player that just disappears is ended about 25 seconds later.
- To watch one person, add `?identity=<identity>` to the endpoint URL, and `&source=camera` or `&source=screen` to choose the picture. One audio section plays one person: offer one audio transceiver per speaker to hear a conversation.
- The token is checked when a session starts. A player that reconnects needs a new token, as this page does.
- When moderation flags a camera and the action is `blur`, a WHEP player gets no video from it until the flag is cleared; audio continues. The SDKs blur the picture instead.
- A `POST` counts against the same rate limits as joining a room.

## If it does not work

| What you see | What to do |
| --- | --- |
| `unauthorized: ...` | Check that `.env` has the complete secret and that the key has not been revoked |
| `forbidden: ...` | The token does not grant `subscribe` |
| "Connected, waiting for someone to publish" | Nobody publishes in `whep-demo` in this project. Start the camera page, with the same API key |
| "Connection lost. Trying again..." | Run the [network test](https://purpleume.com/network-test/) |
| The first viewer stops when a second one starts | Both use the same identity. Give each viewer its own |

More: [WHEP](https://purpleume.com/docs/whep/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/).
