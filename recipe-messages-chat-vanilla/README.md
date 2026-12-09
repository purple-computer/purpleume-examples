# Text chat next to a plain JavaScript video call

A call page with a chat sidebar: a scrolling list, a **Send to** menu (everyone, or one person for a private line) and a text box. Lines travel as purpleUMe room messages, with the sender's name and time; your own lines sit on the right, private ones are outlined, and a line from your server shows as a notice. One HTML file with no build step, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-messages-chat-vanilla&project-name=recipe-messages-chat-vanilla&repository-name=recipe-messages-chat-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/index.html` is served as a static file and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room with messages on, the sidebar, `room.sendMessage` on submit and the `message` event into the list |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-messages-chat-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private), type a name in each and click **Join** in both. Type in one sidebar and the line appears in the other.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-messages-chat-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Messages on.** The page connects with `Room.connect(token, { getToken, messages: true })`. Without `messages: true` nothing is sent or received. The token from `/api/token` carries the grant `message: true`; with `message: false` a participant could read the chat but not write in it.
2. **Sending.** On submit, `room.sendMessage(text, { topic: 'chat' })` sends to everyone else in the room. With someone picked in **Send to**, it is `room.sendMessage(text, { topic: 'chat.private', to: identity })`, and only that person receives it. Your own line is added once the promise resolves; `recipients` in the result is how many people had the chat open, and 0 adds a notice.
3. **Receiving.** `room.on('message', ...)` gets `payload`, `topic`, `from` (`identity`) and `sentAt`. The page ignores other topics, takes the name from the participant, and adds the line with `textContent`, never `innerHTML`, because the payload is whatever someone typed. The event does not say whether a line was sent with `to`, which is why private lines have a topic of their own.
4. **Lines from your server.** A message your backend sends through the REST API (`POST /v1/rooms/{room}/messages`, `client.rooms.sendMessage(room, { payload, topic: 'chat' })` in `@purpleume/server`) arrives without `from`; the page shows it as a notice, for announcements such as "The meeting ends in 5 minutes".
5. **When the chat connection drops.** Messages use a connection of their own next to the call. `messagesState` goes to `connecting` when it drops; the page adds "Chat reconnecting. Lines sent meanwhile are not delivered." and "Chat connected." when it is back.
6. **Who is in the room.** The **Send to** menu is filled from `room.remoteParticipants` and kept up to date with `participantJoined` and `participantLeft`, which also add "joined" and "left" notices.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room and whether they may write (`message: false` for read-only viewers), and take the identity from your user id.
- **History.** Messages are not stored: someone who joins late sees only what is sent after they connect. For history, have the page also post each line to your backend, store it there, and load the last lines when the page opens.
- **Moderation.** purpleUMe moderates video only. Word filters and reports about chat are your app's job: collect reports on your server and remove or ban people with the REST API.
- **Size and rate.** A message is at most 4096 bytes of UTF-8; the text box stops at 1000 characters. A `rate_limited` rejection shows "Slow down a little, then send again."
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `Chat: unavailable` | The server offers no messages for this session. Leave and join again; the call itself keeps working either way |
| **Send** is greyed out | The token does not allow sending (`message: false`) |
| `Not sent (not_found).` | The person picked in **Send to** has left the room |
| `Nobody else has the chat open right now.` | You are alone in the room, or the others' chat connections are reconnecting |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: the identity and the grants (with `message: true`) in the token, seats, the room and name checks, and the request limit. No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
