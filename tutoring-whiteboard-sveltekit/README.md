# Tutoring with a shared whiteboard (SvelteKit)

A tutor opens a lesson and sends the student a link. They see each other beside a whiteboard, and whatever one draws appears on the other's screen: pen, highlighter, eraser, five colours, pages, and a live pointer. Every finished stroke is one room message, so the board needs no realtime server of its own. This is the [tutoring-whiteboard](../tutoring-whiteboard/) example written as a SvelteKit application: two `+server.ts` routes open the lesson and sign the tokens, a [`Lesson`](src/lib/lesson.svelte.ts) class holds the room and the board in runes, and the lesson page is rendered in the browser only, with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=tutoring-whiteboard-sveltekit&project-name=tutoring-whiteboard-sveltekit&repository-name=tutoring-whiteboard-sveltekit&env=PURPLEUME_API_SECRET,TUTOR_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20tutor%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the passcode tutors type to open a lesson. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server. Nothing is kept on the server between requests, so no database is needed.

| File | What it does |
| --- | --- |
| [`src/lib/lesson.svelte.ts`](src/lib/lesson.svelte.ts) | The `Lesson` class: connects with `Room.connect(token, { getToken, messages: true })`, keeps the people, the board and the other side's pointer in `$state.raw`, sends each stroke when the pen is lifted, and answers a newcomer's catch-up |
| [`src/lib/components/Whiteboard.svelte`](src/lib/components/Whiteboard.svelte) | The board: tools, colours, pages, the canvas, the other side's pointer, Download PNG |
| [`src/lib/board.ts`](src/lib/board.ts) | The board as data: strokes with ids, cutting and packing them into messages under 4,096 bytes, checking what arrives, drawing a page |
| [`src/lib/components/LessonRoom.svelte`](src/lib/components/LessonRoom.svelte), [`Tile.svelte`](src/lib/components/Tile.svelte) | The join form, the two videos, Leave and Mute, the student link; leaves the room in the cleanup of `onMount` |
| [`src/routes/+page.svelte`](src/routes/+page.svelte), [`src/routes/lesson/`](src/routes/lesson/) | `/` to open a lesson, and `/lesson#lesson=<link>`, with `ssr = false` in `+page.ts` |
| [`src/routes/api/lesson/+server.ts`](src/routes/api/lesson/+server.ts) | `POST /api/lesson`: checks the tutor passcode and returns a tutor link and a student link, signed and valid for three hours |
| [`src/routes/api/token/+server.ts`](src/routes/api/token/+server.ts) | `POST /api/token`: checks the link and signs a token for its room and role, with the `message` grant |
| [`src/lib/server/lessons.ts`](src/lib/server/lessons.ts), [`handler.ts`](src/lib/server/handler.ts) | What the two routes decide (links, seats, grants, the request limit), and the JSON answer around it |
| [`src/env.ts`](src/env.ts) | Declares `PURPLEUME_API_SECRET` and `TUTOR_PASSCODE` as private variables read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/tutoring-whiteboard-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `TUTOR_PASSCODE` of 12 or more characters, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173, type the passcode and click **Open a lesson**. Join as the tutor, and open the student link in a private window to join as the student. Use headphones or mute the speakers, or the two windows will feed back.
5. Draw in one window: the stroke appears in the other when you lift the pen. Move the mouse over the board to show your pointer, and click **New page**.

`npm run build` writes the Node.js server to `build/`, and `npm start` runs it on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `tutoring-whiteboard-sveltekit/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `TUTOR_PASSCODE`, builds the [`Dockerfile`](Dockerfile), runs it as user `node` on `$PORT` (8080 by default) and checks `GET /healthz`.

## How it works

1. **Links and roles.** `/api/lesson` picks a room name and signs two links: `lesson-<id>.tutor.<expiry>.<mac>` and the same with `student`. The link goes after `#lesson=`, which the browser does not send to any server. `/api/token` mints a token only for the room and role in a valid link; the identity starts with the role (`tutor-…`, `student-…`), and a "seat" brings the same person back when the SDK asks for a new token while reconnecting.
2. **Pages.** The start page renders on the server like any SvelteKit page. `/lesson` exports `ssr = false` from `+page.ts`, because its link is in the hash, which only the browser sees; a missing or malformed link sends the page back to `/`. The signature and the expiry are checked by the server when the page asks for the token. After **Open a lesson**, the student's link travels to the lesson page in the history entry's state (`goto(url, { state })`, read as `page.state`), so only the tutor's page shows it.
3. **One room per lesson page.** `LessonRoom.svelte` creates a `Lesson`, whose SDK objects are in `$state.raw` so Svelte never wraps them in a proxy, and returns a cleanup from `onMount` that leaves: **Leave**, the back button and any client-side navigation end the lesson.
4. **Strokes, not mouse moves.** While the pen is down, points are collected in a plain array and drawn locally, skipping points closer than 3 units; only a finished stroke changes `$state`. When the pen is lifted, `finishStroke` turns the points into one object, `{ id, page, tool, color, points }`, puts it on the board and sends it on the `board` topic. Points are whole numbers on a 1600 x 1000 board, so both screens draw the same picture at any size.
5. **Size.** A room message carries at most 4,096 bytes. `pack` puts as many strokes as fit under 3,800 bytes into one message, and `splitStroke` cuts a long stroke into pieces of 300 points that share their end points.
6. **Receiving.** `decode` checks every field of what arrives (tools, the five colours, whole numbers on the board), because it comes from another browser. Strokes already on the board are skipped by id, so a stroke that arrives twice changes nothing.
7. **Catch-up.** Messages reach the people who are in the room at that moment. When the `messagesState` event says `open`, a newcomer sends `{"t":"hello"}` and the other side answers with the whole board and the current page, with `to` set to the newcomer and 80 ms between messages to stay within the room's rate. Right after messages open a send can still be refused with `not_connected`, so `sendInOrder` tries again up to three times. After a reconnect the question goes out again, and only the strokes that were missed are added. A student who reloads gets the board back this way while the tutor is in the lesson.
8. **The pointer.** Mouse positions go on the `pointer` topic at most ten times a second. Only the newest one is kept; nothing stores them.
9. **Reconnecting.** While the state is `reconnecting`, `readOnly` is true: the board is greyed out and accepts no stroke, so nothing is drawn that the other side would not get.
10. **Pages, clear, download.** Page turns and clearing a page are messages too, so both sides follow. **Download PNG** saves the current page from the canvas.

## Before you go live

- **Who may open a lesson.** `TUTOR_PASSCODE` stands in for your sign-in. Take the room name from your booking, check that the signed-in user is the booking's tutor in `openLesson`, and that the student is its student in `issueToken` ([`src/lib/server/lessons.ts`](src/lib/server/lessons.ts)).
- **Keeping the board.** The board lives in the two browsers. If the tutor and the student both leave, it is gone; to let the student review it later, post the strokes to a `+server.ts` route from `Lesson` (every minute and when leaving), store them in your database, and load them before the catch-up.
- **Expiry.** The links stop working three hours after the lesson was opened; people already in the lesson stay connected. Change `LINK_SECONDS` in `src/lib/server/lessons.ts` for longer lessons.
- **Room size.** One-to-one is a choice of this app, not a limit of the room: anyone with the student link can join. Your plan limits the people in one room (Free 10, Pro 25, Business 100).
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** The limit counts by `getClientAddress()`. Vercel fills it in; with `adapter-node` behind a proxy, set `ADDRESS_HEADER` and `XFF_DEPTH` as [`render.yaml`](render.yaml) does, and make sure clients cannot set that header themselves.
- **The secret.** Keep `PURPLEUME_API_SECRET` and `TUTOR_PASSCODE` private in `src/env.ts`. Do not mark them `public`, and do not use `$app/env/public` for them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set TUTOR_PASSCODE ...` | Put the values in `.env` and restart, or add them to the project's environment variables |
| `wrong passcode` | Type the value of `TUTOR_PASSCODE` |
| `link: not a lesson of this server, or expired` | Open a new lesson; links last three hours, and stop working when the server's API key secret changes |
| `/lesson` sends you back to the start page | The address has no `#lesson=` part, or it was cut when copied; copy the whole link |
| Strokes do not arrive | Check that `Room.connect` has `messages: true` and that the token has `message: true` |
| The board is grey and says read-only | The connection is being restored; it comes back by itself |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server logic (the passcode, signed and expired links, roles and seats, the grants, the request limit), of the board (strokes added once, clearing, pages, cutting long strokes, packing under the size limit, rejecting malformed messages, pointer positions), of the `Lesson` helpers (the link in the hash, tiles, sending in order with the retry on `not_connected`), and the two `+server.ts` routes called as SvelteKit calls them. No request goes to purpleUMe. `npm run typecheck` runs `svelte-check`.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
