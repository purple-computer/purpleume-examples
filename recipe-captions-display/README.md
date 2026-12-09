# React recipe: live captions from transcript messages

A Vite + React call with a caption bar over the video and a transcript beside it. The captions come from a program that listens to the room, such as a Python participant that runs speech recognition and calls `send_transcript`; this page is the receiving side. `useRoomEvent('message')` reads the `transcript` topic, and a reducer keyed by segment turns partial text into final lines. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. Speech recognition runs in your own program. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-captions-display&project-name=recipe-captions-display&repository-name=recipe-captions-display&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/captions.ts`](src/captions.ts) | Which messages are captions, and the reducer: a segment's partial text is replaced in place until it is final |
| [`src/useCaptions.ts`](src/useCaptions.ts) | `useRoomEvent('message')` into that reducer, for the whole call |
| [`src/CaptionBar.tsx`](src/CaptionBar.tsx) | The last two segments over the video, with the speaker's name |
| [`src/TranscriptPanel.tsx`](src/TranscriptPanel.tsx) | Final lines with their time, auto-scroll that stops when the user scrolls up, and **Copy** |
| [`src/Call.tsx`](src/Call.tsx) | The video tiles, the **Hide captions** toggle (kept in `localStorage`) and the two panels |
| [`src/App.tsx`](src/App.tsx) | The join form, and `RoomProvider` with `options={{ messages: true }}` |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token with `message: false`, so people in the call receive captions but cannot send any |
| [`scripts/captions.mjs`](scripts/captions.mjs) | `npm run captions`: sends a few lines of captions through the REST API, to try the page without speech recognition |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-captions-display
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, and join the room `captions-demo` from both. Use headphones or mute the speakers, or the two windows will feed back.
5. Send captions into the room. The words appear one by one in the caption bar, and each finished sentence goes into the transcript:

   ```sh
   npm run captions -- captions-demo
   ```

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-captions-display/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### The captioning participant

In production, captions come from a program in the room. With the Python SDK (`pip install "purpleume[rtc]"`), it joins as the identity `captioner` with a token that may send messages, receives the audio, runs your speech recognition and sends each segment:

```python
from purpleume import AccessToken, Grants, rtc

token = AccessToken(api_secret).mint(room="captions-demo", identity="captioner", grants=Grants(publish=False, message=True))
room = await rtc.connect(token, messages=True)
# for each result of your recognizer:
await rtc.send_transcript(room, text, segment=segment_id, final=is_final, speaker=speaker_identity, language="en")
```

See [Join from Go and Python](https://purpleume.com/docs/join-from-server/) for receiving audio, and [`python-voice-agent`](../python-voice-agent) for a program that does it.

## How it works

1. **The payload.** A caption is a message on the topic `transcript` whose payload is `{"segment", "text", "final", "speaker", "language"}`, the form in the docs. `speaker` is the identity of who spoke; without it, the sender.
2. **Who may caption.** `parseTranscript` accepts a transcript only without `from` (your server sent it through the REST API) or from the identity `captioner`. `/api/token` gives browsers `user-...` identities with `message: false`, so no one in the call can send one, and no page can join as `captioner`.
3. **Listening from the start.** `useCaptions` calls `useRoomEvent('message', ...)` in `Call`, which is mounted for the whole call. It listens from the moment of joining and again after a reconnect. `RoomProvider` gets `options={{ messages: true }}`; without it, no message arrives.
4. **Partial and final.** The reducer keys each caption by sender and segment. Partial text for a known segment replaces the old text in place, so a line grows instead of repeating; once `final` is true, later text for that segment is ignored. An unchanged update returns the same state, so React skips the render.
5. **The caption bar** shows the last two segments, partial or final, over the bottom of the video. The speaker's name comes from the participant list, or the identity for someone who has left. **Hide captions** hides the bar; captions keep arriving, and the transcript keeps growing.
6. **The transcript** lists final lines only, with the time the segment began. A run of lines by the same speaker shows the name once. It follows new lines until the user scrolls up, and **Copy** puts the whole text on the clipboard.
7. **Long calls.** The reducer keeps the newest 500 final lines and drops older ones.
8. **Text, not HTML.** Caption text is rendered as React children, never with `dangerouslySetInnerHTML`.

## Before you go live

- **History.** Messages are delivered to the people who are in the room with messages open; the room keeps no history. Someone who joins halfway sees captions from that moment. If the full transcript matters, have the captioning program also save it on your server, and load the earlier part when the panel opens.
- **The captioner's token.** Mint it on your server with the identity `captioner` and `message: true`, and keep that identity out of the tokens you give browsers, as `api/token.js` does.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `npm run captions` says `Not sent: not_found` | Nobody is in that room right now; join it in the browser first |
| No captions appear | Check that `RoomProvider` has `options={{ messages: true }}`, and that your program joins as `captioner` or your server sends without joining |
| Captions from your own program are ignored | It joined with another identity; use `captioner`, or change `CAPTIONER_IDENTITY` in `src/captions.ts` |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (`message: false`, seats, the request limit), of the caption reducer (the documented payload, who may caption, partial text replaced and frozen by final, the 500-line limit), of the caption bar and the transcript, and of `npm run captions` with a stand-in for the REST client. No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [join from Go and Python](https://purpleume.com/docs/join-from-server/), [React SDK](https://purpleume.com/docs/react-sdk/).
