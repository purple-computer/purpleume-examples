# React recipe: emoji reactions

A Vite + React call where people react without unmuting. A click sends `{"r":"clap"}` on the `reactions` topic, every page floats the emoji over the sender's tile for a moment, and a row of counts shows the last minute of reactions. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and room messages.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reactions-react&project-name=recipe-reactions-react&repository-name=recipe-reactions-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/useReactions.ts`](src/useReactions.ts) | The hook: sends a reaction, takes the `reactions` messages of the room into short-lived state, honours `rateLimited`, and counts the last minute |
| [`src/reactions.ts`](src/reactions.ts) | The six reactions, the message format, the per-sender cooldown, and the capped list of floating emoji |
| [`src/ReactionBar.tsx`](src/ReactionBar.tsx) | The buttons, the counts, and the layer that floats the emoji over a tile |
| [`src/Call.tsx`](src/Call.tsx), [`src/App.tsx`](src/App.tsx) | The tiles, the join form, and `RoomProvider` with messages on |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reactions-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, join the same room from both, and click a reaction in one of them. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-reactions-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Messages on.** The token has the `message` grant, and `RoomProvider` gets `options={{ messages: true }}`. `useMessages('reactions')` gives `send` and `canSend`; the buttons are enabled while `canSend` is true.
2. **Sending.** A click sends `{"r":"clap"}` with `send`. Your own messages do not come back to you, so the hook floats your emoji over your own tile at once, without waiting for the network.
3. **Receiving.** `useRoomEvent('message', ...)` takes each message on the `reactions` topic. `parseReaction` accepts only the six codes in `reactions.ts`; the emoji drawn on screen comes from that table, never from the payload, and goes in as React text.
4. **Short-lived state.** Each reaction is an object with an id, the sender's identity (from `from`, which the server sets) and a time. The list holds at most 40; the CSS animation's end removes an emoji, and one interval for the whole list drops anything older than the animation. The counts are computed from a one-minute log with `useMemo`.
5. **Separate from the video.** The float layer is its own component next to a memoized video component, so a burst of claps does not draw the video elements again. With "reduce motion" set in the system, the emoji fades in place instead of rising.
6. **Too many.** Each page sends at most one reaction every 600 ms, and each page also drops reactions from one sender that come faster than that, so a modified page cannot fill everyone's screen. If the server still finds this page sending too much, `rateLimited` fires and the buttons are greyed out for `retryAfterMs`.

## Before you go live

- **Viewers can react too.** A token with `publish: false` and `message: true` lets a webinar audience react without sending video or sound.
- **Message limits.** Each participant may send 20 messages a second (bursts of 40), and a room 100 a second together with your server's messages. A crowded room where everyone reacts at once reaches the room limit sooner than a single sender; keep the cooldown, or make it longer for large rooms. The limits are in the [messages docs](https://purpleume.com/docs/messages/#limits).
- **Totals after the call.** Reactions are not kept anywhere. If you want totals after the session, send them to your own backend as well.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| The reaction buttons stay greyed out | Messages are not open: check `options={{ messages: true }}` on `RoomProvider` and `message: true` in the grants |
| Your emoji shows, the other window shows nothing | Its messages were reconnecting, or the click came within the 600 ms cooldown. Try again |
| `Not sent: rate_limited` | Too many messages in a short time; wait a moment |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the `message` grant, seats, the request limit), of the reaction format and cooldown, of the capped and expiring list and the counts, and of `useReactions` with the buttons (what a click sends, the cooldown, reactions landing on the right tile, unknown codes and floods dropped, `rateLimited`). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [React SDK](https://purpleume.com/docs/react-sdk/).
