# React recipe: text chat with room messages

A Vite + React call with a chat panel beside the video: lines go out with `send` of `useMessages('chat')`, arrive through the same hook, and your server can post notices into the room through the REST API. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-messages-chat-react&project-name=recipe-messages-chat-react&repository-name=recipe-messages-chat-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/ChatPanel.tsx`](src/ChatPanel.tsx) | The chat: `useMessages('chat')`, the unread count, the composer (Enter sends, Shift+Enter starts a new line), and notices from your server |
| [`src/App.tsx`](src/App.tsx) | The join form, and `RoomProvider` with `options={{ messages: true }}` |
| [`src/Call.tsx`](src/Call.tsx) | The video tiles, with the chat panel beside them for the whole call |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token with the `message` grant |
| [`scripts/notice.mjs`](scripts/notice.mjs) | `npm run notice`: posts a notice into a room with `rooms.sendMessage` of `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-messages-chat-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, join the same room from both and write in the chat. Use headphones or mute the speakers, or the two windows will feed back.
5. To post a notice from the server into the room:

   ```sh
   npm run notice -- chat-demo "The recording starts in one minute"
   ```

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-messages-chat-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The grant and the connection.** `api/token.js` signs tokens with `message: true` in the grants: that is what lets a participant send. `RoomProvider` gets `options={{ messages: true }}`, so it opens the message connection together with the room.
2. **Receiving.** `useMessages('chat', { limit: 300 })` returns the lines on the `chat` topic that arrived while `ChatPanel` was mounted, oldest first, and keeps the newest 300. Each one has `payload`, `from` (the sender's identity, set by the server) and `sentAt`. The name comes from `participant.name`, or from the participant list for someone who has left.
3. **Sending.** The composer calls `send(text)` of the same hook; the line appears as yours once the server took it. If it fails, the text stays in the box with the reason, so the person can send it again.
4. **When you can send.** `canSend` is true while the message connection is `open` and the token allows sending. The box is disabled and says **Connecting the chat...** until then.
5. **Unread.** While the drawer is closed, lines from others are counted on the **Chat** button; opening it clears the count. The panel stays mounted when it is closed, because the lines live in its state.
6. **Notices from your server.** `scripts/notice.mjs` calls `rooms.sendMessage(room, { payload, topic: 'chat' })` with the API key secret. A line without `from` came from your server, so `ChatPanel` shows it as a notice in grey.
7. **Text, not HTML.** Lines are rendered as React children, never with `dangerouslySetInnerHTML`, so a message cannot inject markup.

## Before you go live

- **History.** Messages are delivered to the people who are in the room with messages open; the room keeps no history. If people who join later should see earlier lines, store the lines in your backend and load them when the call page opens.
- **Filtering.** purpleUMe moderation checks video. Filter or report chat lines in your own code if your app needs it.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id. Give `message: false` to people who should only read.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The box stays on **Connecting the chat...** | Check that `RoomProvider` has `options={{ messages: true }}`, and that a firewall does not block the connection |
| **Your token cannot send messages** | The token has `message: false`; change the grants in `api/token.js` |
| `Not sent: rate_limited` | Too many messages in a short time; wait a moment |
| `npm run notice` says `not_found` | Nobody is in that room right now |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the `message` grant, seats, the request limit), of `ChatPanel` (the topic, senders, notices, text not HTML, Enter and Shift+Enter, a failed send, the disabled composer, unread) and of the notice script. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [React SDK](https://purpleume.com/docs/react-sdk/).
