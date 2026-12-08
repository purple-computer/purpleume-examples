# Mute a participant's microphone from a Node.js server

A teacher mutes one student's microphone, or every student's at once, and lets them speak again later. The buttons on the teacher's page ask a small Node.js function; the function checks that the caller is a teacher of that room and calls `participants.mute` of `@purpleume/server`. Every page updates its microphone icons from the `trackMuted` event, and the muted student is told who muted them.

**On the Pro plan, the free allowance and the beta credit cover about 139 hours of class a month during the beta** (a teacher and nine students, 720p, video not moderated), and the free allowance alone about 69 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-remote-mute-node&project-name=recipe-remote-mute-node&repository-name=recipe-remote-mute-node&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20teacher%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a teacher passcode. On Vercel, `public/index.html` is a static file and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`api/mute.js`](api/mute.js) | `POST /api/mute`: checks that the caller is a teacher of the room, then mutes or unmutes one student's microphone, or every student's |
| [`api/token.js`](api/token.js) | `POST /api/token`: a token for a student, or for a teacher when the passcode is right |
| [`lib/seat.js`](lib/seat.js) | The "seat": the caller's identity with an HMAC, so the server knows who asks without a database |
| [`public/index.html`](public/index.html) | The class page: **Mute mic** / **Allow mic** on each tile and **Mute all** for the teacher, microphone icons for everyone, a notice for the muted student |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-remote-mute-node
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `TEACHER_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window, type a name and the teacher passcode, and click **Join**. Open it in one or two private windows (or another browser) and join the same room without the passcode. Use headphones or mute the speakers, or the windows will feed back.
5. In the teacher's window, click **Mute mic** on a student's tile, then **Allow mic**; try **Mute all** and **Let everyone speak**.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-remote-mute-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `TEACHER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Who is the teacher.** `/api/token` makes `teacher-<uuid>` when the request carries the right `TEACHER_PASSCODE` and `student-<uuid>` otherwise, and returns a seat with it: the identity and an HMAC of it and the room. The page sends the seat back with every mute request, when the SDK reconnects, and when you join the same room again, so you keep your identity as a signed-in user would.
2. **The check.** `/api/mute` answers 403 unless the seat is a teacher's for this room. Then it calls `participants.mute(room, identity, { muted, sources: ['microphone'] })` with the API key secret, which never leaves the server. Only the microphone is muted; the camera keeps going.
3. **Mute all.** The function lists the room with `participants.listAll(room)`, skips the teachers and mutes everyone else with one call each, in parallel with `Promise.allSettled`, so one failure does not stop the rest. It answers how many calls worked and how many failed.
4. **The icons.** No page changes an icon on the response. `trackMuted` fires on every page for every track whose state changed, the teacher's own included, and the page redraws that tile from `publication.muted`.
5. **The muted student.** For their own microphone, `trackMuted` comes with `publication.mutedByServer` set. The page says the teacher muted them. Their own **Mute** button still works, but unmuting while the teacher's mute holds is refused with the error code `forbidden`: the server's mute and the student's own mute are kept apart (`mutedByServer`, `mutedByPublisher`).

## How long a mute lasts

A mute from the server holds for that identity and that source (here the microphone) until the room closes. If the student publishes the microphone again, leaves and joins again, or joins from another tab with the same identity, the microphone starts muted. The student cannot lift it. Only the server can, with `muted: false` while the student is in the room: that is **Allow mic** and **Let everyone speak** here. When the last person leaves, the room ends and the mutes with it.

In this example a student who clears the page and joins without a seat gets a new identity, which is not muted. With your own sign-in, identities come from user ids and the mute follows the person.

## Before you go live

- **Your sign-in.** The passcode stands in for your own users. Store the teacher of each class room when your app picks the room name, check it with your session in `api/mute.js`, and take identities from your user ids.
- **Listen-only classes.** If students should never speak in a lecture, say so in their token instead: `grants: { sources: ['camera'] }`, or `publish: false` for watching only. The microphone then cannot be published at all.
- **Large classes.** Mute all is one REST call per student. For thirty students that is thirty calls in parallel; the icons settle within a moment rather than all at once.
- **An audit trail.** `api/mute.js` writes who muted whom to the log. Keep it in your database.
- **The request limits.** The limits are counted in memory. On Vercel each instance counts for itself; add your platform's rate limiting or a shared store.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set TEACHER_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `wrong teacher passcode` | Type the passcode exactly; leave the field empty to join as a student |
| `Could not change the microphone: only a teacher of this room can mute people` | You joined without the passcode, or in another room. Leave, change the room name or clear the page, and join as teacher |
| `Could not change the microphone: not in the room` | The student had already left |
| `Muted: 3, 1 failed` | One call was refused; the server log says why. Click **Mute all** again |
| `The teacher has muted your microphone.` when a student clicks **Unmute** | That is the server's mute holding. The teacher clicks **Allow mic** |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the two functions with a fake `fetch`: roles and passcodes, a student's seat or a teacher seat of another room cannot mute, a teacher mutes and unmutes one student with `sources: ['microphone']`, teachers are not muted, and Mute all lists the room, skips teachers and counts a failed call. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/).
