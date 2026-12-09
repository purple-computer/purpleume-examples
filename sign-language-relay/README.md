# Video calls with a pinned sign-language interpreter in Next.js

A Deaf participant and a hearing participant talk through a sign-language interpreter who joins the call. A coordinator sets up the call and sends three links; the server decides which link is which role, so every page knows who the interpreter is. For the Deaf participant the interpreter's video carries the conversation: the page pins it large, keeps it in place whoever speaks, keeps it beside a shared screen, and asks for its sharpest simulcast layer. The interpreter gets a camera setup screen with a frame to fill and a warning when their own connection is weak. A chat beside the video carries names, addresses and numbers, and on-screen notices show who joined or left. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 460 hours of three-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 230 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=sign-language-relay&project-name=sign-language-relay&repository-name=sign-language-relay&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20coordinator&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the calls, and asks for two values: your API key secret and the coordinator's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/join/[code]/token/route.ts`](app/api/join/[code]/token/route.ts) | `POST`: the token for the role a link names, with the identity `interpreter-<call>` for the interpreter and the same `maxResolution` in every token |
| [`app/api/join/[code]/route.ts`](app/api/join/[code]/route.ts) | `GET`: the link's role and the interpreter's identity, for the page's layout |
| [`app/api/calls/route.ts`](app/api/calls/route.ts), [`app/api/calls/[id]/end/route.ts`](app/api/calls/[id]/end/route.ts) | A call with a link per role; ending it with `rooms.close`; coordinators only |
| [`lib/calls.ts`](lib/calls.ts) | Calls, their links and the identities of the roles |
| [`app/call.tsx`](app/call.tsx) | The call: the pinned layout for the Deaf participant (with `setQuality('high')` on the interpreter's video), the grid for the others, the interpreter's connection warning, the chat and the notices |
| [`app/c/[code]/join.tsx`](app/c/[code]/join.tsx) | Client Component: a link's page, with the interpreter's camera setup |
| [`app/host/page.tsx`](app/host/page.tsx) | Client Component: the coordinator's sign-in, new calls, links and **End the call** |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/sign-language-relay
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/host, sign in with the passcode, type three names and press **Create the links**.
5. Open each link in its own private window (or another browser or device): the Deaf participant's and the hearing participant's links show **Join the call**; the interpreter's link shows the camera setup first, then **Start interpreting**.
6. In the Deaf participant's window the interpreter is large and stays there. Share a screen from the hearing participant's window: the interpreter keeps a large panel beside it.

Use headphones or mute the speakers, or the windows will feed back. On your computer the calls are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `sign-language-relay/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the calls can stay in memory, but they are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

## How it works

1. **Roles from the server.** `POST /api/calls` makes a call with a random id, the room `slr-<id>`, and a random code per role. A link's code is the only thing the browser holds; `GET /api/join/<code>` answers the role and the interpreter's identity, `interpreter-<call>`, so every page pins the same participant.
2. **Tokens.** `POST /api/join/<code>/token` mints a token for the call's room with the role's identity, the name, and the role in `metadata`. The callers may publish the camera, the microphone and a screen; the interpreter the camera and the microphone; everybody may send messages. Every token of the room carries `maxResolution: '720p'`: the first participant to join fixes the room's maximum resolution, so the tokens of one room must agree, and 720p works on every plan.
3. **The interpreter's camera.** The setup screen previews the camera at 1280x720 and 30 frames a second, shows what the camera delivers, and warns when the frame rate is low, with a dashed frame for hands, face and upper body. In the call `useCamera` publishes with the same settings; signing reads better at a steady frame rate than at a higher resolution that stutters.
4. **The pinned layout.** For the Deaf participant, `PinnedLayout` finds the interpreter by identity and shows their camera large, the others as small tiles, whoever is speaking. With a shared screen it switches to two panels: the screen and the interpreter side by side. It calls `setQuality('high')` and `setPriority(1)` on the interpreter's video, so the server forwards the top simulcast layer when the connection allows and gives it bandwidth first. The hearing participant and the interpreter see a grid.
5. **The interpreter's connection.** The interpreter's page reads their own `connectionQuality` and shows a warning when it is `poor` or `lost`.
6. **Chat and notices.** `useMessages('chat')` carries text for spelling; the first send is retried while the message channel is still opening. `participantJoined` and `participantLeft` become on-screen notices, for what a hearing person would notice by sound.
7. **Ending.** **End the call** marks the call ended, so its links stop working, and closes the room with `rooms.close`. Every page gets `disconnected` with the reason `room_closed`.

## Before you go live

- **Your sign-in.** Replace the coordinator passcode with your staff accounts, and send each link only to its person, or have participants sign in and take their role from their account.
- **Test with interpreters and Deaf users.** Frame rate, framing, the size of the pinned view and the layout during screen share are choices to make with the people who use them, before you settle on defaults.
- **A change of interpreter.** The pin follows the identity `interpreter-<call>`. For a second interpreter who takes over mid-call, give them their own identity, keep the current interpreter's identity on the call, and have the pages ask for it again when it changes.
- **Resolution.** 720p is the default on every plan. 1080p in tokens needs the Business plan; then put `1080p` in every token of the room.
- **Room size.** A call is three people; Free rooms hold 10. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the calls need Redis: add Upstash under Storage in the project, and deploy again |
| `this link is not valid` | The call has ended, the link is incomplete or older than a day, or the calls were lost when the server restarted (memory) |
| The setup screen says the frame rate is low | Add light in front of the interpreter and close other apps that use the camera |
| "Your connection is weak" for the interpreter | Move closer to the Wi-Fi router or use a cable, and run the [network test](https://purpleume.com/network-test/) |
| `room_resolution_mismatch` | Tokens of one room asked for different maximum resolutions: give every token of the room the same `maxResolution` |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests of the routes with a made-up secret and a stand-in for the REST client: each link's role and identity, the interpreter's identity given to every page, the same `maxResolution` in every token, the grants of each role, ending a call closing the room and stopping the links, `not_found` from the close, the coordinator's cookie, and made-up codes. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [simulcast](https://purpleume.com/docs/simulcast/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
