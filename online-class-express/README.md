# Online class with Express

A teacher starts a class and gives the students a code. Students join with their name and watch and hear the teacher, who can share their screen. Students raise a hand; the teacher lets one of them speak, and everyone sees and hears that student until the teacher stops them. There is a text chat, and purpleUMe checks every video and blurs or hides what it flags. This is the [online-class](../online-class) example on one Express server: routes in `app.mjs`, a plain HTML page and a module script, no build step.

**On the Pro plan, the free allowance and the beta credit cover about 52 hours of class a month during the beta** (a teacher and nine students, with the teacher's camera and screen moderated the whole time), and the free allowance alone about 26 hours after it. Every student on camera adds to the cost while they speak. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video: about 30 minutes or 5 hours of class with the teacher's camera and screen. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: `POST /api/teacher`, `/api/join`, `/api/token`, `/api/speak`, `/api/end`, `/api/leave`, `GET /api/me`, the page and `GET /healthz` |
| [`classes.mjs`](classes.mjs) | Classes, sessions and who may speak, in memory |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The page for both sides, with `@purpleume/rtc`: the teacher's camera, screen share, the students with Allow to speak, raising a hand, and the chat |
| [`test/`](test) | Tests of the routes and the class store, with a made-up secret and a fake REST client |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class-express
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 8 or more characters for `TEACHER_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode under "Teach a class" and press **Start a class**. The page shows the class code and a link.
5. Open the link in a private window (or another browser), type a name and press **Join**. Press **Share screen** in the teacher's window, **Raise hand** in the student's window, and **Allow to speak** next to that student.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `online-class-express/render.yaml`. Render asks for the secret and the passcode, builds the [`Dockerfile`](Dockerfile), runs one instance and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `online-class-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `TEACHER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, keep one replica, and give it a public domain.

## How it works

1. **The teacher.** `POST /api/teacher` checks the passcode, which stands in for your sign-in, and starts a session: a random id in an HttpOnly cookie, with the role and the class kept on the server. The server makes a class code, such as `K7MQ2D`, and a room name (`class-<uuid>`) that nobody types.
2. **Students.** `POST /api/join` takes only the code and a name. The server looks up the room and makes a random identity for the student (`s-<uuid>`), which others in the class see; the cookie stays private. The browser never picks a room or an identity.
3. **The token.** `POST /api/token` reads the session and calls `new AccessToken({ apiSecret }).mint({ room, identity, name, ttl: 600, grants, moderation: true })`. The teacher's grants allow `camera`, `microphone` and `screen`; a student's have `publish: false` until the teacher allows them to speak, so purpleUMe refuses anything they try to publish. All tokens have `message: true` for the chat. The page passes the same route as `getToken`, so the SDK gets a new token when it reconnects.
4. **The page.** `public/app.js` imports `/rtc.js`, which Express serves from `node_modules/@purpleume/rtc/dist/index.js`: the SDK's ES module build has no imports of its own, so no bundler is needed. It calls `Room.connect(token, { getToken, messages: true })`, publishes by role, and redraws the tiles after the room's events (`trackSubscribed`, `participantLeft` and others).
5. **Screen share.** `publishScreen()` publishes the screen as a second video track next to the camera. Students show it large, with the teacher's camera beside it. When the teacher stops sharing from the browser's own bar, the SDK unpublishes the track.
6. **Raising a hand.** The student's page sends a message with the topic `hand` to the teacher only (`room.sendMessage(payload, { topic: 'hand', to: 'teacher' })`).
7. **Allowing to speak.** A token's grants are fixed for the connection it opens. So `POST /api/speak` records the decision, lifts any server mute with `participants.mute(room, identity, { muted: false, sources })`, and sends the student a message with the topic `speak` with `rooms.sendMessage` from `@purpleume/server`. The student's page leaves and joins again with a new token, which now allows the camera and the microphone, and publishes both. Messages from the server arrive without a sender, and the page acts only on those, so another student cannot fake one.
8. **Stopping.** Stop speaking records the decision, mutes the student's camera and microphone for the room (it takes effect at once, whatever the student's page does), and sends the same message, so the page joins again with a token that cannot publish. A mute set by the server can only be lifted by the server; until the page has rejoined, its Unmute button is disabled.
9. **Moderation.** Every token turns moderation on. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
10. **Ending.** End class removes the class first, so nobody gets a new token, then closes the room with `rooms.close`, which disconnects everyone.
11. **Limits.** `express-rate-limit` allows 120 requests a minute per IP address on `/api`, and 10 tries of the teacher's passcode per IP address in 10 minutes.

## Before you go live

This example shows the mechanics. Running classes is your responsibility:

- **One process.** The classes and the sessions live in one Node process's memory and are lost on restart. Run a single instance; before you scale out, move them to a shared store such as Redis (the [online-class](../online-class) example has a Redis store).
- **Sign-in.** Replace the shared passcode with your own accounts for teachers, and, if your classes are not open to anyone with the code, for students too. Keep the rule that the server decides the room and the identity.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the teacher's and the students' video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and the class sees no video. Choose the fail mode before your first class, or move to a paid plan, which has no monthly limit.
- **Children.** If your students are children, follow the law where you operate on their data and their consent, and write terms of use.
- **Recordings.** purpleUMe does not record classes. If your school needs recordings, record them on your own server; [`go-recorder`](../go-recorder/) in this repository is a sample of a server-side recorder. Tell the class when you record.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Render's and Railway's do; then the rate limits count real addresses and the cookie is marked `Secure`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` (or the service's variables) and restart |
| `Set TEACHER_PASSCODE to at least 8 characters` | Set a passcode of 8 or more characters in the same place |
| `no class with this code` | Check the code, or the teacher ended the class. Classes are gone after a restart |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone (and, for the teacher, screen sharing) for the site in the browser |
| `did not get the message` after Allow to speak | The student was reconnecting. Press the button again |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `too many requests, slow down` | More than 120 requests a minute, or 10 passcode tries in 10 minutes, from one address. Wait a little |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with a made-up secret: the passcode and its rate limit, the room, identity and grants in the teacher's and the students' tokens, Allow to speak and Stop speaking (the mute and the message from the server), who may do that, ending the class, leaving, and the class store, with the REST client replaced by a fake. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
