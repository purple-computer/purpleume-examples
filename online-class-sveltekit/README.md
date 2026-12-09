# Online class: one teacher, many students (SvelteKit)

The [online-class](../online-class/) example written as a SvelteKit application. A teacher starts a class and gives the students a code. Students join with their name and watch and hear the teacher, who can share their screen. Students raise a hand; the teacher lets one of them speak, and everyone sees and hears that student until the teacher stops them. There is a text chat, and purpleUMe checks every video and blurs or hides what it flags.

**On the Pro plan, the free allowance and the beta credit cover about 52 hours of class a month during the beta** (a teacher and nine students, with the teacher's camera and screen moderated the whole time), and the free allowance alone about 26 hours after it. Every student on camera adds to the cost while they speak. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video: about 30 minutes or 5 hours of class with the teacher's camera and screen. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=online-class-sveltekit&project-name=online-class-sveltekit&repository-name=online-class-sveltekit&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%208%20or%20more%20characters%20that%20the%20teacher%20types%20to%20start%20a%20class&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the classes, and asks for two values: your API key secret and the teacher's passcode. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server.

| File | What it does |
| --- | --- |
| [`src/routes/+page.server.ts`](src/routes/+page.server.ts), [`+page.svelte`](src/routes/+page.svelte) | The two forms as form actions: `?/join` (a student, with the code and a name; the server makes their identity) and `?/teacher` (checks the passcode and starts a class: the server makes the class code and the room name) |
| [`src/routes/class/+page.server.ts`](src/routes/class/+page.server.ts), [`+page.svelte`](src/routes/class/+page.svelte) | The class: the teacher's or a student's view, by the session behind the cookie |
| [`src/lib/components/TeacherView.svelte`](src/lib/components/TeacherView.svelte), [`src/lib/teacher.svelte.ts`](src/lib/teacher.svelte.ts) | The teacher's camera, microphone and screen share, the list of students with Allow to speak, and the chat |
| [`src/lib/components/StudentView.svelte`](src/lib/components/StudentView.svelte), [`src/lib/student.svelte.ts`](src/lib/student.svelte.ts) | Watching the class, raising a hand, joining again with a new token when the teacher allows or stops speaking |
| [`src/lib/classroom.ts`](src/lib/classroom.ts) | Shared by both: tokens for the SDK, one connection at a time, sending messages, the microphone |
| [`src/lib/components/ClassTile.svelte`](src/lib/components/ClassTile.svelte), [`src/lib/attach.ts`](src/lib/attach.ts) | One participant's camera or screen; `{@attach track(t)}` attaches a track to the element it is on |
| [`src/routes/api/token/+server.ts`](src/routes/api/token/+server.ts), [`src/lib/server/tokens.ts`](src/lib/server/tokens.ts) | A connection token for the visitor's class, with the grants the server decides |
| [`src/routes/api/speak/+server.ts`](src/routes/api/speak/+server.ts), [`src/routes/api/end/+server.ts`](src/routes/api/end/+server.ts), [`src/lib/server/class-actions.ts`](src/lib/server/class-actions.ts) | The teacher allows a student to speak or stops them, and ends the class |
| [`src/lib/server/context.ts`](src/lib/server/context.ts), [`src/env.ts`](src/env.ts) | Shared by the server code: the private settings, the session cookie, limits |
| [`src/lib/server/memory-store.ts`](src/lib/server/memory-store.ts), [`src/lib/server/redis-store.ts`](src/lib/server/redis-store.ts) | Classes and sessions: in memory in one server process, in Redis on Vercel |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 8 or more characters for `TEACHER_PASSCODE`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173, type the passcode under "Teach a class" and press Start a class. The page shows the class code and a link.
5. Open the link in a private window (or another browser), type a name and press Join. Open one more to have two students. Press Share screen in the teacher's window, raise a hand in a student's window, and press Allow to speak next to that student.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

On your computer the classes are kept in memory, so they are gone when the server restarts. Nothing else is needed. `npm run build` writes the Node.js server to `build/`; to run it on your computer with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`, or `adapter-node` refuses the forms as cross-site submissions.

## How it works

1. **The teacher.** The passcode is checked on the server, in a form action, and stands in for your sign-in. The server makes a class code, such as `K7MQ2D`, and a room name that nobody types. The teacher's token allows the camera, the microphone and the screen.
2. **Students.** A student sends only the code and a name. The server looks up the room, makes a random identity for the student, and keeps both in its store, behind a random cookie. The browser never picks a room or an identity, and the identity others see is not the cookie.
3. **Watching.** A student's token has `publish: false`: they receive the teacher's video and audio, and can send chat messages, but purpleUMe refuses anything they try to publish.
4. **Screen share.** `publishScreen()` publishes the screen as a second video track next to the camera. Students show it large, with the teacher's camera beside it. When the teacher stops sharing from the browser's own bar, the SDK unpublishes the track.
5. **Raising a hand.** The student's page sends a message with the topic `hand` to the teacher only. Right after the messages channel opens, a send can answer `not_connected`, so the page tries it again for a few seconds.
6. **Allowing to speak.** A token's grants are fixed for the connection it opens; they cannot be changed while the student is connected. So when the teacher presses Allow to speak, the server records the decision and sends the student a message with the topic `speak` from the REST API. The student's page leaves and joins again with a new token from `/api/token`, which now allows the camera and the microphone, and publishes both. Everyone sees the new tiles appear. Messages from the server arrive without a sender, and the page acts only on those, so another student cannot fake one; and the decision is in the token, so a page that rejoins without it can still publish nothing.
7. **Stopping.** Stop speaking records the decision, mutes the student's camera and microphone for the room through the REST API (it takes effect at once, whatever the student's page does), and sends the same message, so the page joins again with a token that cannot publish. Until it has, the student's page shows the microphone as muted by the teacher: a mute set by the server can only be lifted by the server, and the SDK refuses to unmute it with `forbidden`.
8. **Moderation.** Every token turns moderation on. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
9. **Ending.** End class removes the class from the store first, so nobody gets a new token, then closes the room, which disconnects everyone.
10. **Limits.** Every form action and endpoint counts requests per session and per IP address. Starting a class allows 10 tries in 10 minutes per IP address, so the passcode cannot be guessed by trying.

The SDK's `Room` changes in place, so `TeacherClass` and `StudentClass` keep it in a plain private field, out of Svelte's `$state` proxies, and count its events in a `$state` version that a `$derived` view reads again. Each tile keeps its track in a `$derived`, which changes only when the track does, so `{@attach}` does not detach and attach the same track on every event. SvelteKit renders the pages on the server; the views join in `onMount`, which runs in the browser only, and leave in its cleanup. The settings are declared in [`src/env.ts`](src/env.ts) and read from `$app/env/private`, which SvelteKit refuses to bundle into code that runs in the browser.

## Deploy it

- **Vercel.** The button above. Each request can run in a new instance there, so the classes must be in Redis: the application refuses to start a class on Vercel without it.
- **Render, or any container host.** The [`Dockerfile`](Dockerfile) builds the `adapter-node` server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. On Render: New > Blueprint, pick your copy of this repository, and set the Blueprint path to `online-class-sveltekit/render.yaml`. One instance keeps the classes in memory; to run more, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

## Before you go live

This example shows the mechanics. Running classes is your responsibility:

- **Sign-in.** Replace the shared passcode with your own accounts for teachers (for example with Auth.js for SvelteKit), and, if your classes are not open to anyone with the code, for students too. Keep the rule that the server decides the room and the identity.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the teacher's and the students' video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and the class sees no video. The page shows a notice meanwhile. Choose the fail mode before your first class, or move to a paid plan, which has no monthly limit.
- **Children.** If your students are children, follow the law where you operate on their data and their consent, and write terms of use.
- **Recordings.** purpleUMe does not record classes. If your school needs recordings, record them on your own server; [`go-recorder`](../go-recorder/) in this repository is a sample of a server-side recorder. Tell the class when you record.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** On Vercel and Render the visitor's address comes from the platform's `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **The secrets.** The API key secret and the passcode are private variables in [`src/env.ts`](src/env.ts), read from `$app/env/private`. Do not mark them public, and do not use `$app/env/public` for them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Set TEACHER_PASSCODE to at least 8 characters` | Add a passcode of 8 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the classes need Redis: add Upstash under Storage in the project, and deploy again |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address, or `PROTOCOL_HEADER` and `HOST_HEADER` |
| `no class with this code` | Check the code, or the teacher ended the class. On your computer, classes are gone after a restart |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone (and, for the teacher, screen sharing) for the site in the browser |
| `did not get the message` after Allow to speak | The student was reconnecting. Press the button again |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the in-memory store (class codes, who may speak, expiry, request limits), the name check, the tokens and the passcode, Allow to speak, Stop speaking and End class with a stand-in for purpleUMe's REST API, and the form actions, page loads and API routes called the way SvelteKit calls them (the passcode, joining with a code, the student's token that cannot publish, teacher-only routes, leaving, the limit on starting a class). They need no purpleUMe account. `npm run typecheck` runs `svelte-check`.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
