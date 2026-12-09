# Interpreter on demand

Two people are already in a video call when they find they need an interpreter. Either of them picks a language pair and presses **Request interpreter**. The server offers the request to the first interpreter who is available for that pair, and their console rings. When they accept, the server mints them a token for the call's room, and they join as a third participant, with their tile placed between the two callers. **Done with interpreter** removes them and the call goes on; the interpreted minutes are recorded. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 460 hours a month of three-person calls during the beta** (720p, video not moderated), and the free allowance alone about 230 hours after it. A call without an interpreter costs two thirds of that. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=interpreter-on-demand&project-name=interpreter-on-demand&repository-name=interpreter-on-demand&env=PURPLEUME_API_SECRET,HOST_PASSCODE,INTERPRETER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20passcode%20for%20the%20staff%20who%20start%20calls%20and%20one%20for%20the%20interpreters%2C%20each%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, asks for your API key secret and the two passcodes, and adds an Upstash Redis database for the calls, the interpreters and the requests (on Vercel each request may run in a new instance, so memory does not hold them).

| File | What it does |
| --- | --- |
| [`lib/calls.ts`](lib/calls.ts) | Calls, interpreters and requests: who may act on a call, the callers' tokens, matching (`advance`), **accept** with the interpreter's token, and **release** with the minutes |
| [`app/api/calls/`](app/api/calls/) | The callers' routes: start a call, tokens, the request status, **Request interpreter**, **Done with interpreter** |
| [`app/api/interpreter/`](app/api/interpreter/) | The interpreters' routes: sign in with language pairs, availability, the inbox, accept or decline, token, leave |
| [`app/call.tsx`](app/call.tsx) | The call for both callers: the interpreter slot, the status line from the server's messages, the buttons |
| [`app/interpreter/console.tsx`](app/interpreter/console.tsx) | The interpreter's console: available or away, the incoming offer, the call |
| [`app/page.tsx`](app/page.tsx), [`app/host/[id]/`](app/host/[id]/), [`app/call/[code]/`](app/call/[code]/) | Starting a call, the host's call page with the guest's link, the guest's page |
| [`lib/host.ts`](lib/host.ts), [`lib/interpreter-session.ts`](lib/interpreter-session.ts) | The sign-ins with `HOST_PASSCODE` and `INTERPRETER_PASSCODE` |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/interpreter-on-demand
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and two passcodes of 12 characters or more as `HOST_PASSCODE` and `INTERPRETER_PASSCODE`. Start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, sign in with `HOST_PASSCODE` and press **Start a call**. Open the guest link in a private window, type a name and join.
5. In another browser, open http://localhost:3000/interpreter, sign in with `INTERPRETER_PASSCODE`, tick a language pair and press **Be available**.
6. In the call, pick the same pair and press **Request interpreter**. The console rings; press **Accept and join**. The interpreter appears between the callers. Press **Done with interpreter**: they leave, the call goes on, and the minutes appear under the tiles. Use headphones or mute the speakers, or the windows will feed back.

Without Upstash, the calls and the interpreters live in the memory of the server and are lost on restart.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `interpreter-on-demand/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **A call.** The host starts a call: the server stores it with the room `call-<id>` (`ROOM_PREFIX` changes the start) and a secret code for the guest's link `/call/<code>`. The code is not a token: `POST /api/calls/token` looks it up and mints the guest's token. The host's routes need the host's cookie and the call's id.
2. **Interpreters.** An interpreter signs in with their name and language pairs; the server keeps their profile, whether they are available, and the call they are in. Their console asks `GET /api/interpreter/inbox` every two seconds, which also marks them as present.
3. **Request.** Either caller's **Request interpreter** stores the request with the pair, and the server tells both callers with `rooms.sendMessage` on the topic `interpreter`. Their pages accept status messages only without `from`, which only the server can send.
4. **Matching.** `advance` offers the request to the first interpreter who is available, not in a call, present in the last 20 seconds, has the pair, has not declined it, and is not already offered another call. An offer not answered in 30 seconds goes to the next interpreter. It runs on every poll of the consoles and the calls, so no timer process is needed.
5. **Accept.** The interpreter's **Accept and join** marks them busy, tells the callers who is joining, and returns a token for the call's room with the identity `interpreter-<id>` and a name that says the pair. Nothing changes in the room before that: the interpreter is a new participant in a room that is already running. The callers' pages find the tile by the identity and place it in the middle.
6. **Release.** **Done with interpreter** asks `participants.list` when the interpreter joined (`joinedAt`), records the minutes, removes the interpreter with `participants.remove`, and makes them available again. An interpreter who leaves on their own is freed the same way, without the removal.

## Before you go live

- **Your accounts.** Replace the passcodes in `lib/host.ts` and `lib/interpreter-session.ts` with your sign-in, and keep interpreters, their pairs and their rates in your database.
- **Matching with a lock.** On several instances, two polls can run `advance` at once. Take a short lock in Redis around it (`SET ... NX PX`), so one interpreter is never offered two calls.
- **Ringing.** The offer shows only in an open console. Add a sound and a browser notification, and a push notification from your own service for interpreters who step away.
- **The guest link.** It lets one guest in; a second device with the same link replaces the first. Give each call a new link, and end calls you no longer need.
- **Simultaneous interpretation.** Here everyone hears everyone and takes turns (consecutive interpretation). Separate audio per language would need a different design, for example a room per language.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` or `Set INTERPRETER_PASSCODE ...` | Set both passcodes in `.env` or the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| **Looking for an interpreter** does not change | No interpreter for that pair is available with the console open, or all of them declined |
| `This call link is not valid.` after a restart | Without Upstash the calls were in memory; start a new call |
| The interpreter's console says `sign in first` after a restart | Sign in again: the profile was in memory |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes and of the matching with a stand-in for the REST client: starting calls and the callers' tokens, offering the request to an available interpreter for the pair only, an interpreter who is away, accepting (the token for the running room, busy, the `joining` message, tokens for reconnects only for that interpreter), declined and unanswered offers moving on, **Done with interpreter** with the minutes from `joinedAt` and the removal, an interpreter who leaves, the interpreter sign-in, and `GET /healthz`. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [messages](https://purpleume.com/docs/messages/), [REST API](https://purpleume.com/docs/api/).
