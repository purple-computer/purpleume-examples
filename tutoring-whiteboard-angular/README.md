# Tutoring with a shared whiteboard, in Angular

A tutor opens a lesson and sends the student a link. They see each other beside a whiteboard, and whatever one draws appears on the other's screen: pen, highlighter, eraser, five colours, pages, and a live pointer. Every finished stroke is one room message, so the board needs no realtime server of its own. This is the [tutoring-whiteboard](../tutoring-whiteboard/) example written the Angular way: standalone components, a route guard, an injectable [`LessonRoomService`](src/app/lesson-room.service.ts) that holds the room and the board in signals, and [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc). The server functions are the same.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=tutoring-whiteboard-angular&project-name=tutoring-whiteboard-angular&repository-name=tutoring-whiteboard-angular&env=PURPLEUME_API_SECRET,TUTOR_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20tutor%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the passcode tutors type to open a lesson. On Vercel, `ng build` writes the app to static files, the files in `api/` run as functions, and [`vercel.json`](vercel.json) names the output folder and sends `/lesson` to `index.html`.

| File | What it does |
| --- | --- |
| [`src/app/lesson-room.service.ts`](src/app/lesson-room.service.ts) | Connects with `Room.connect(token, { getToken, messages: true })`, keeps the people, the board and the other side's pointer in signals, sends each stroke when the pen is lifted, answers a newcomer's catch-up, and leaves when it is destroyed |
| [`src/app/whiteboard.ts`](src/app/whiteboard.ts) | The board component: tools, colours, pages, the canvas, pointer listeners that do not run change detection, Download PNG |
| [`src/app/board.ts`](src/app/board.ts) | The board as data: strokes with ids, cutting and packing them into messages under 4,096 bytes, checking what arrives, drawing a page |
| [`src/app/lesson.ts`](src/app/lesson.ts) | The lesson route: provides `LessonRoomService`, the join form, the two videos, Leave and Mute, the student link |
| [`src/app/lesson-link.guard.ts`](src/app/lesson-link.guard.ts), [`src/app/app.routes.ts`](src/app/app.routes.ts) | `/` to open a lesson and `/lesson#lesson=<link>`, guarded by a `CanActivateFn` that checks the link's shape |
| [`src/app/lesson-api.ts`](src/app/lesson-api.ts), [`src/app/home.ts`](src/app/home.ts) | The calls to `api/` with `HttpClient`, and the start page with the tutor passcode |
| [`api/lesson.js`](api/lesson.js) | `POST /api/lesson`: checks the tutor passcode and returns a tutor link and a student link, signed and valid for three hours |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the link and signs a token for its room and role, with the `message` grant |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same functions, and the built app |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/tutoring-whiteboard-angular
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `TUTOR_PASSCODE` of 12 or more characters, then start the server and `ng serve` together:

   ```sh
   npm run dev
   ```

4. Open http://localhost:4200, type the passcode and click **Open a lesson**. Join as the tutor, and open the student link in a private window to join as the student. Use headphones or mute the speakers, or the two windows will feed back.
5. Draw in one window: the stroke appears in the other when you lift the pen. Move the mouse over the board to show your pointer, and click **New page**.

`npm run build` writes the app to `dist/browser`, and `npm start` serves it with the functions on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `tutoring-whiteboard-angular/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `TUTOR_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Links and roles.** `api/lesson.js` picks a room name and signs two links: `lesson-<id>.tutor.<expiry>.<mac>` and the same with `student`. The link goes after `#lesson=`, which the browser does not send to any server. `api/token.js` mints a token only for the room and role in a valid link; the identity starts with the role (`tutor-…`, `student-…`), and a "seat" brings the same person back when the SDK asks for a new token while reconnecting.
2. **Routes.** `/lesson` is guarded by `lessonLinkGuard`, which reads the fragment and sends a missing or malformed link back to `/`. The signature and the expiry are checked by the server when the page asks for the token. After **Open a lesson**, the student's link travels to the lesson route in the navigation state, so only the tutor's page shows it.
3. **One service per lesson.** `LessonComponent` lists `LessonRoomService` in its `providers`, so the service is created with the route and destroyed with it; `DestroyRef.onDestroy` leaves the room, so **Leave**, the back button and any other navigation end the lesson.
4. **Strokes, not mouse moves.** The board component adds its pointer listeners with `addEventListener`, so mouse moves do not schedule change detection in this zoneless app. While the pen is down, points are collected and drawn locally, skipping points closer than 3 units. When it is lifted, `finishStroke` turns them into one object, `{ id, page, tool, color, points }`, puts it on the `board` signal and sends it on the `board` topic. Points are whole numbers on a 1600 x 1000 board, so both screens draw the same picture at any size.
5. **Size.** A room message carries at most 4,096 bytes. `pack` puts as many strokes as fit under 3,800 bytes into one message, and `splitStroke` cuts a long stroke into pieces of 300 points that share their end points.
6. **Receiving.** `decode` checks every field of what arrives (tools, the five colours, whole numbers on the board), because it comes from another browser. Strokes already on the board are skipped by id, so a stroke that arrives twice changes nothing.
7. **Catch-up.** Messages reach the people who are in the room at that moment. When the `messagesState` event says `open`, a newcomer sends `{"t":"hello"}` and the other side answers with the whole board and the current page, with `to` set to the newcomer and 80 ms between messages to stay within the room's rate. Right after messages open a send can still be refused with `not_connected`, so the service tries again up to three times. After a reconnect the question goes out again, and only the strokes that were missed are added.
8. **The pointer.** Mouse positions go on the `pointer` topic at most ten times a second. Only the newest one is kept, in a signal; nothing stores them.
9. **Reconnecting.** While the state is `reconnecting`, `readOnly` is true: the board is greyed out and accepts no stroke, so nothing is drawn that the other side would not get.

## Before you go live

- **Who may open a lesson.** `TUTOR_PASSCODE` stands in for your sign-in. Take the room name from your booking, check that the signed-in user is the booking's tutor in `api/lesson.js`, and that the student is its student in `api/token.js`.
- **Keeping the board.** The board lives in the two browsers. If the tutor and the student both leave, it is gone; to let the student review it later, post the strokes to your backend from `LessonRoomService` (every minute and when leaving) and load them before the catch-up.
- **Expiry.** The links stop working three hours after the lesson was opened; people already in the lesson stay connected. Change `LINK_SECONDS` in `api/lesson.js` for longer lessons.
- **Room size.** One-to-one is a choice of this app, not a limit of the room: anyone with the student link can join. Your plan limits the people in one room (Free 10, Pro 25, Business 100).
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server/index.ts` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Keep it in the server's environment. Angular's `environment.ts` files are compiled into the browser bundle and are not the place for it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set TUTOR_PASSCODE ...` | Put the values in `.env` and restart, or add them to the project's environment variables |
| `HTTP 502`, and `http proxy error: /api/...` in the log | The server is not running on port 3000. Start it with `npm run dev`, which runs both |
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

runs the tests of the two functions (the passcode, signed and expired links, roles and seats, the grants, the request limit) and of the board (strokes added once, clearing, pages, cutting long strokes, packing under the size limit, rejecting malformed messages, pointer positions) with Vitest, then `ng test` for the route guard and the `appAttachTrack` directive. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
