# Live AMA (Q&A)

A guest answers questions live on camera. Viewers watch, type questions and upvote the ones they want answered. Questions go to the server first: the moderator approves or rejects each one, and only approved questions reach the public list. When the moderator presses **Put on screen**, the question appears as a card over the guest's video on every viewer's page at the same moment, and in large type on the guest's own page. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 55 hours a month of a session with a guest and 24 viewers during the beta** (25 people, 720p, video not moderated), and the free allowance alone about 27 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=ama-live&project-name=ama-live&repository-name=ama-live&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20guest%20and%20the%20moderator&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, asks for your API key secret and the staff passcode, and adds an Upstash Redis database for the questions and votes (on Vercel each request may run in a new instance, so memory does not hold them).

| File | What it does |
| --- | --- |
| [`lib/ama.ts`](lib/ama.ts) | The session: questions and their state, the board viewers load, approving, and **Put on screen** with a server message |
| [`app/api/questions/route.ts`](app/api/questions/route.ts) | `GET`: the approved questions by votes and the one on screen. `POST`: a new question, pending |
| [`app/api/questions/vote/route.ts`](app/api/questions/vote/route.ts) | `POST`: one vote per viewer per approved question |
| [`app/api/token/route.ts`](app/api/token/route.ts), [`app/api/me/route.ts`](app/api/me/route.ts) | The viewer's watch-only token; the viewer's id cookie and votes |
| [`app/api/staff/`](app/api/staff/) | Staff routes: sign in, the guest's token, all questions, review, **Put on screen**, **End the session** |
| [`app/viewer.tsx`](app/viewer.tsx) | The viewers' page: the guest's video with the question card, the list with upvotes, the box to ask |
| [`app/guest/guest-view.tsx`](app/guest/guest-view.tsx) | The guest's page: camera and microphone, the current question in large type |
| [`app/moderate/moderate.tsx`](app/moderate/moderate.tsx) | The moderator's console: incoming, approved by votes, answered |
| [`app/use-server-message.ts`](app/use-server-message.ts) | `useMessages` for messages the server sent, and only those |
| [`lib/staff.ts`](lib/staff.ts) | The staff sign-in with `HOST_PASSCODE` and a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ama-live
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/guest, sign in with the passcode and press **Go on camera**.
5. Open http://localhost:3000 in a private window: you see the guest. Ask a question. In a third window, open http://localhost:3000/moderate and sign in: the question is under **Incoming**. **Approve** it; it appears on the viewer's list, where you can upvote it. **Put on screen** shows it over the guest's video and on the guest's page. Use headphones or mute the speakers, or the windows will feed back.

Without Upstash, the questions live in the memory of the server and are lost on restart.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `ama-live/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Viewers watch only.** The viewer's page gets an id cookie from `/api/me`, then a token from `POST /api/token`: the session's room (`AMA_ROOM`, `ama-live` by default), the cookie id as identity, `publish: false` and `message: false`. The guest's token, from a staff route, allows the camera and the microphone.
2. **Questions go to the server, not the room.** `POST /api/questions` stores the question as pending, with the viewer's id as author (never shown). A viewer can have three questions waiting at once. Nothing is sent to the room, so unapproved text is on nobody's screen.
3. **Review.** The moderator's console lists every question every two seconds. **Approve** marks it approved and sends a server message on the topic `questions` to the room with `rooms.sendMessage`; each viewer's page reloads the board when it arrives.
4. **Votes.** `POST /api/questions/vote` sets a key for that viewer and question only if it is absent, then adds one to the count, so a viewer counts once per question.
5. **Put on screen.** The server stores the question as the current one (and the previous one as answered), then sends it on the topic `question`. The pages receive it with `useMessages('question')` and accept it only without `from`: any participant could send on any topic, and only messages from the server lack a sender. The guest's page shows the same text.
6. **Late joiners.** Messages reach the people connected at that moment. A page that opens later, or reconnects, loads the board and the current question from `GET /api/questions`.
7. **End the session.** `rooms.close` ends the room for everyone; the viewers' pages see `room_closed` and say the session has ended.

## Before you go live

- **Your sign-in.** Replace the passcode in `lib/staff.ts` with your auth library, with separate roles for the guest and the moderator, and give viewers accounts so questions and votes belong to a person rather than a cookie.
- **Room size.** Viewers count toward the room size of your plan (Free 10, Pro 25, Business 100 participants). For a larger audience, keep the room for the guest and send the video out another way, for example over [WHEP](https://purpleume.com/docs/whep/), and keep the questions on your site.
- **What viewers write.** purpleUMe moderation checks video, not text. The moderator's approval is the filter here; add a word list or your own text classifier before questions reach the console if the volume is high.
- **Rate limits.** Add your platform's rate limiting in front of `/api/questions` and `/api/questions/vote`, and set a spending limit in the dashboard.
- **After the session.** The answered questions keep the time they were answered: export them for a follow-up post.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Set `HOST_PASSCODE` in `.env` or the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| The guest is not on camera yet | The guest has not pressed **Go on camera**, or their camera was refused |
| `wait until the moderator has read your questions` | Three questions of that viewer are pending; the moderator approves or rejects them |
| The card appears only after a reload | The page was reconnecting when the message was sent; it loads the current question when it connects again |
| `room_full` or a viewer cannot join | The room is at your plan's room size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes with a stand-in for the REST client: the viewer cookie and the watch-only token, pending questions kept off the board and out of the room, the limit of pending questions, review by staff only and the `questions` message, one vote per viewer, **Put on screen** with the `question` message and the previous question answered, the staff sign-in, the guest token, closing the room, and `GET /healthz`. No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [React SDK](https://purpleume.com/docs/react-sdk/), [REST API](https://purpleume.com/docs/api/).
